import { DEFAULT_MODEL_OPTION, execAgentFile } from './shared.js';
import {
  OPENCODE_PERMISSION_CAPABILITY,
  appendOpenCodePermissionBypass,
  appendOpenCodeWorkspaceDir,
  isOpenCodeV2,
} from '../opencode-permissions.js';
import { getRememberedLiveModels } from '../models.js';
import type { RuntimeAgentDef, RuntimeModelOption } from '../types.js';

const OPENCODE_VARIANT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
const OPENCODE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._/:@-]*$/u;
const OPENCODE_MODELS_TIMEOUT_MS = 15_000;
const OPENCODE_MODELS_MAX_BUFFER = 8 * 1024 * 1024;

const OPENCODE_VARIANT_LABELS: Record<string, string> = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
};

/** OpenCode's variant ids are user-facing names (`low`, `xhigh`, ...). */
export function openCodeVariantLabel(id: string): string {
  const known = OPENCODE_VARIANT_LABELS[id.toLowerCase()];
  if (known) return known;
  return id
    .split(/[_-]/u)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function reasoningOptions(ids: readonly string[]): RuntimeModelOption[] {
  return [
    { id: 'default', label: 'Default' },
    ...ids.map((id) => ({ id, label: openCodeVariantLabel(id) })),
  ];
}

const OPENCODE_FALLBACK_MODELS: RuntimeModelOption[] = [
  DEFAULT_MODEL_OPTION,
  {
    id: 'anthropic/claude-sonnet-4-5',
    label: 'anthropic/claude-sonnet-4-5',
  },
  {
    id: 'openai/gpt-5.6-sol',
    label: 'openai/gpt-5.6-sol',
  },
  {
    id: 'openai/gpt-5.6-terra',
    label: 'openai/gpt-5.6-terra',
  },
  {
    id: 'openai/gpt-5.6-luna',
    label: 'openai/gpt-5.6-luna',
  },
  { id: 'openai/gpt-5', label: 'openai/gpt-5' },
  { id: 'google/gemini-2.5-pro', label: 'google/gemini-2.5-pro' },
];

function parseVerboseModelMetadata(
  lines: string[],
  start: number,
): { value: Record<string, unknown> | null; end: number } {
  let buffer = '';
  for (let index = start; index < lines.length; index += 1) {
    buffer += `${lines[index]}\n`;
    if (!lines[index]!.trimEnd().endsWith('}')) continue;
    try {
      const parsed = JSON.parse(buffer) as unknown;
      return {
        value: parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? parsed as Record<string, unknown>
          : null,
        end: index,
      };
    } catch {
      // Nested objects close before the outer metadata object. Keep reading
      // until the complete JSON value parses.
    }
  }
  return { value: null, end: start - 1 };
}

/**
 * Parse `opencode models --verbose`, retaining each model's exact variant
 * names. Plain one-id-per-line output remains accepted as a compatibility
 * fallback, but only verbose metadata can advertise reasoning choices.
 */
export function parseOpenCodeModels(stdout: string): RuntimeModelOption[] | null {
  const lines = String(stdout || '').split('\n');
  const models: RuntimeModelOption[] = [DEFAULT_MODEL_OPTION];
  const seen = new Set<string>();
  for (let index = 0; index < lines.length; index += 1) {
    const id = lines[index]!.trim();
    if (!OPENCODE_MODEL_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const next = lines[index + 1]?.trimStart();
    const metadata = next?.startsWith('{')
      ? parseVerboseModelMetadata(lines, index + 1)
      : { value: null, end: index };
    const variants = metadata.value?.['variants'];
    const variantIds = variants && typeof variants === 'object' && !Array.isArray(variants)
      ? Object.keys(variants).filter((variant) => OPENCODE_VARIANT_ID.test(variant))
      : [];
    models.push({
      id,
      label: id,
      ...(variantIds.length > 0
        ? { reasoningOptions: reasoningOptions(variantIds) }
        : {}),
    });
    index = Math.max(index, metadata.end);
  }
  return models.length > 1 ? models : null;
}

function apiModelId(entry: Record<string, unknown>): string | null {
  const providerId =
    typeof entry['providerID'] === 'string' ? entry['providerID'].trim() : '';
  const rawId =
    typeof entry['id'] === 'string'
      ? entry['id'].trim()
      : typeof entry['modelID'] === 'string'
        ? entry['modelID'].trim()
        : '';
  if (!providerId || !rawId) return null;
  const id = rawId.includes('/') ? rawId : `${providerId}/${rawId}`;
  return OPENCODE_MODEL_ID.test(id) ? id : null;
}

function apiVariantIds(entry: Record<string, unknown>): string[] {
  const variants = entry['variants'];
  if (!Array.isArray(variants)) return [];
  const ids = new Set<string>();
  for (const variant of variants) {
    const id =
      typeof variant === 'string'
        ? variant
        : variant && typeof variant === 'object' && !Array.isArray(variant)
          ? (variant as Record<string, unknown>)['id']
          : null;
    if (
      typeof id === 'string'
      && id !== 'default'
      && OPENCODE_VARIANT_ID.test(id)
    ) {
      ids.add(id);
    }
  }
  return [...ids];
}

/**
 * Parse `opencode api model.list`.
 *
 * OpenCode v2 removed the variant metadata that `opencode models --verbose`
 * carried on v1, but its local server API still publishes every model's exact
 * `variants[]`. The response is either the operation envelope `{ data: [...] }`
 * or a bare array. Variant ids are the values the CLI accepts after `#` in
 * `-m provider/model#variant`.
 *
 * Returned models are sorted by id so the picker stays deterministic across
 * detection runs; the synthetic CLI-default option stays first.
 */
export function parseOpenCodeModelList(stdout: string): RuntimeModelOption[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(stdout || '').trim());
  } catch {
    return null;
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)['data']
      : null;
  if (!Array.isArray(rawList)) return null;

  const models: RuntimeModelOption[] = [DEFAULT_MODEL_OPTION];
  const seen = new Set<string>(['default']);
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    if (entry['enabled'] === false) continue;
    const id = apiModelId(entry);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const variantIds = apiVariantIds(entry);
    models.push({
      id,
      label: id,
      ...(variantIds.length > 0
        ? { reasoningOptions: reasoningOptions(variantIds) }
        : {}),
    });
  }
  if (models.length <= 1) return null;
  return [
    models[0]!,
    ...models.slice(1).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  ];
}

function supportsOpenCodeVariant(
  modelId: string | null | undefined,
  variant: string | null | undefined,
): variant is string {
  if (!modelId || modelId === 'default' || !variant || variant === 'default') return false;
  const live = getRememberedLiveModels('opencode').find((model) => model.id === modelId);
  return Boolean(live?.reasoningOptions?.some((option) => option.id === variant));
}

export const opencodeAgentDef = {
    id: 'opencode',
    name: 'OpenCode',
    bin: 'opencode-cli',
    fallbackBins: ['opencode'],
    versionArgs: ['--version'],
    ...OPENCODE_PERMISSION_CAPABILITY,
    // Model discovery is a two-generation read:
    //
    //   v2 — `opencode api model.list` is the only surface that still exposes
    //        each model's `variants[]`. `models --verbose` silently ignores
    //        `--verbose` and prints plain ids, so the old parser cannot see
    //        variants at all.
    //   v1 — no `api` operation; `models --verbose` carries the variant map.
    //
    // API first keeps v2 variant-aware; the v1 parser remains the fallback for
    // older builds and for a v2 install whose background server is unavailable.
    // Real-world model listings can take >8s (provider-registry round-trip), so
    // both calls keep the 15s budget the rest of the agent defs use. A failed
    // probe falls through to `fallbackModels`, which deliberately does not guess
    // variants.
    fetchModels: async (resolvedBin, env) => {
      try {
        const { stdout } = await execAgentFile(resolvedBin, ['api', 'model.list'], {
          env,
          timeout: OPENCODE_MODELS_TIMEOUT_MS,
          maxBuffer: OPENCODE_MODELS_MAX_BUFFER,
        });
        const parsed = parseOpenCodeModelList(String(stdout));
        if (parsed && parsed.length > 1) return parsed;
      } catch {
        // v1 builds do not ship the `api` operation; fall through.
      }
      try {
        const { stdout } = await execAgentFile(resolvedBin, ['models', '--verbose'], {
          env,
          timeout: OPENCODE_MODELS_TIMEOUT_MS,
          maxBuffer: OPENCODE_MODELS_MAX_BUFFER,
        });
        return parseOpenCodeModels(String(stdout));
      } catch {
        return null;
      }
    },
    fallbackModels: OPENCODE_FALLBACK_MODELS,
    // OpenCode 1.18.x exposes provider/model-specific variants through
    // `models --verbose`; v2 exposes them through `api model.list` and folds a
    // selected variant into the model id (`provider/model#variant`) because the
    // separate `--variant` flag is gone. The fallback keeps Sol/Terra/Luna model
    // ids usable during a catalog outage but does not guess their variants.
    // Unknown model/variant pairs omit the variant rather than inventing a
    // provider capability or preventing the base model from running.
    //
    // Prompt delivered via stdin (`opencode run` with no message argv) to
    // avoid Windows `spawn ENAMETOOLONG` while preserving OpenCode's
    // structured stream. A literal `-` is parsed as a positional message by
    // OpenCode 1.14.x and can surface as "Session not found".
    buildArgs: (_prompt, _imagePaths, _extra, options = {}, runtimeContext = {}) => {
      const args = [
        'run',
        '--format',
        'json',
      ];
      appendOpenCodePermissionBypass(args, 'opencode');
      appendOpenCodeWorkspaceDir(args, runtimeContext.cwd, 'opencode');
      // Capture-style resume: OpenCode mints its own session id (reported on
      // the stream as `sessionID`, e.g. `ses_...`). On a follow-up turn the
      // daemon continues that session with `-s <id>` instead of re-sending the
      // flattened transcript, so the first upstream call reuses the warm prefix
      // cache. `-s` continues an EXISTING session (the create turn passes no id
      // and we capture the one OpenCode generated), mirroring codex.
      const resumeSessionId =
        typeof runtimeContext.resumeSessionId === 'string' &&
        runtimeContext.resumeSessionId.length > 0
          ? runtimeContext.resumeSessionId
          : null;
      if (resumeSessionId) {
        args.push('-s', resumeSessionId);
      }
      // v2 folds the variant into the model id (`provider/model#variant`)
      // and has no `--variant` flag; v1 selects it with the separate flag,
      // gated on the live model catalog (`models --verbose` on v1,
      // `api model.list` on v2).
      const isV2 = isOpenCodeV2('opencode');
      if (options.model && options.model !== 'default') {
        const model =
          isV2 && options.reasoning && options.reasoning !== 'default' && !options.model.includes('#')
            ? `${options.model}#${options.reasoning}`
            : options.model;
        args.push('-m', model);
      }
      if (!isV2 && supportsOpenCodeVariant(options.model, options.reasoning)) {
        args.push('--variant', options.reasoning);
      }
      return args;
    },
    promptViaStdin: true,
    // OpenCode's CLI carries its own session across spawns: on a follow-up turn
    // the daemon resumes the captured session id (`-s <id>`) instead of
    // re-flattening the transcript. Capture-style — the resume handle is the
    // `sessionID` captured from the stream, not a daemon-minted id.
    resumesSessionViaCli: true,
    capturesSessionIdFromStream: true,
    streamFormat: 'json-event-stream',
    eventParser: 'opencode',
    // OpenCode reads MCP servers from its layered config (global ~/.config
    // /opencode/opencode.json + project opencode.json + OPENCODE_CONFIG
    // + OPENCODE_CONFIG_CONTENT). The env-var form lets the daemon hand
    // user-configured external MCP servers to a single `opencode run`
    // invocation without polluting the user's saved config files. See
    // <https://opencode.ai/docs/config> and issue #2142.
    externalMcpInjection: 'opencode-env-content',
} satisfies RuntimeAgentDef;
