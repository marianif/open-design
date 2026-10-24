// @vitest-environment jsdom
//
// OpenCode model variants (provider/model#variant) are discovered per model
// route. The compact home picker and the top-bar picker must expose them and
// write the selection through the same persisted `agentModels` choice the run
// uses. This spec wires the real merge shape, not a bare callback, so a pick
// that the config would silently drop fails here.

import { useRef, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeAgentModelChoice } from '../../src/App';
import { InlineModelSwitcher } from '../../src/components/InlineModelSwitcher';
import type { AgentInfo, AppConfig } from '../../src/types';

vi.mock('../../src/providers/provider-models', () => ({
  fetchProviderModels: vi.fn(async () => ({ ok: false, models: [] })),
}));

const baseConfig: AppConfig = {
  mode: 'daemon',
  apiKey: '',
  apiProtocol: 'anthropic',
  apiVersion: '',
  baseUrl: 'https://api.anthropic.com',
  model: 'claude-sonnet-4-5',
  apiProviderBaseUrl: 'https://api.anthropic.com',
  apiProtocolConfigs: {},
  agentId: 'opencode',
  skillId: null,
  designSystemId: null,
  onboardingCompleted: true,
  mediaProviders: {},
  agentModels: {},
  agentCliEnv: {},
};

const opencodeAgent: AgentInfo = {
  id: 'opencode',
  name: 'OpenCode',
  bin: 'opencode',
  available: true,
  version: '2.0.26',
  models: [
    {
      id: 'opencode-go/plain',
      label: 'opencode-go/plain',
    },
    {
      id: 'opencode-go/deepseek-v4.1-flash',
      label: 'opencode-go/deepseek-v4.1-flash',
      reasoningOptions: [
        { id: 'default', label: 'Default' },
        { id: 'low', label: 'Low' },
        { id: 'high', label: 'High' },
        { id: 'max', label: 'Max' },
      ],
    },
    {
      id: 'opencode-go/deepseek-v4-pro',
      label: 'opencode-go/deepseek-v4-pro',
      reasoningOptions: [
        { id: 'default', label: 'Default' },
        { id: 'high', label: 'High' },
        { id: 'max', label: 'Max' },
      ],
    },
  ],
};

function StatefulSwitcher({
  initialConfig,
  compact = true,
}: {
  initialConfig?: Partial<AppConfig>;
  compact?: boolean;
}) {
  const [config, setConfig] = useState<AppConfig>({ ...baseConfig, ...initialConfig });
  const persistedRef = useRef(config);
  return (
    <InlineModelSwitcher
      config={config}
      agents={[opencodeAgent]}
      providerModelsCache={{}}
      compact={compact}
      daemonLive
      onModeChange={vi.fn()}
      onAgentChange={vi.fn()}
      onAgentModelChange={(agentId, choice) => {
        const current = persistedRef.current;
        const merged = mergeAgentModelChoice(
          current.agentModels?.[agentId] ?? {},
          choice,
        );
        const next: AppConfig = {
          ...current,
          agentModels: { ...(current.agentModels ?? {}), [agentId]: merged },
        };
        persistedRef.current = next;
        setConfig(next);
      }}
      onApiProtocolChange={vi.fn()}
      onApiModelChange={vi.fn()}
      onOpenSettings={vi.fn()}
    />
  );
}

function chipText(): string {
  return screen.getByTestId('inline-model-switcher-chip').textContent ?? '';
}

function openSwitcher(): HTMLElement {
  fireEvent.click(screen.getByTestId('inline-model-switcher-chip'));
  return screen.getByTestId('inline-model-switcher-popover');
}

function variantSelect(testId: string): HTMLSelectElement {
  return screen.getByTestId(testId) as HTMLSelectElement;
}

function variantOptionLabels(select: HTMLSelectElement): string[] {
  return Array.from(select.options).map((option) => option.textContent ?? '');
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OpenCode model variants', () => {
  it('keeps the compact picker open after choosing a variant-capable model', () => {
    render(
      <StatefulSwitcher
        initialConfig={{
          agentModels: { opencode: { model: 'opencode-go/plain' } },
        }}
      />,
    );

    openSwitcher();
    expect(screen.queryByTestId('inline-model-switcher-compact-variant')).toBeNull();

    fireEvent.click(
      screen.getByTestId(
        'inline-model-switcher-compact-model-opencode-go/deepseek-v4.1-flash',
      ),
    );

    // The picker stays open so the variant can be chosen in the same visit.
    expect(screen.getByTestId('inline-model-switcher-popover')).toBeTruthy();
    const select = variantSelect('inline-model-switcher-compact-variant');
    expect(variantOptionLabels(select)).toEqual(['Default', 'Low', 'High', 'Max']);
    expect(select.value).toBe('default');
  });

  it('persists a compact variant pick and shows it in the chip', () => {
    render(
      <StatefulSwitcher
        initialConfig={{
          agentModels: { opencode: { model: 'opencode-go/plain' } },
        }}
      />,
    );

    openSwitcher();
    fireEvent.click(
      screen.getByTestId(
        'inline-model-switcher-compact-model-opencode-go/deepseek-v4.1-flash',
      ),
    );
    fireEvent.change(variantSelect('inline-model-switcher-compact-variant'), {
      target: { value: 'high' },
    });

    expect(chipText()).toContain('deepseek-v4.1-flash');
    expect(chipText()).toContain('High');
    expect(screen.queryByTestId('inline-model-switcher-popover')).toBeNull();
  });

  it('exposes variants in the top-bar picker and keeps it open', () => {
    render(
      <StatefulSwitcher
        compact={false}
        initialConfig={{
          agentModels: {
            opencode: {
              model: 'opencode-go/deepseek-v4.1-flash',
              reasoning: 'low',
            },
          },
        }}
      />,
    );

    openSwitcher();
    const select = variantSelect('inline-model-switcher-agent-variant');
    expect(select.value).toBe('low');
    expect(variantOptionLabels(select)).toEqual(['Default', 'Low', 'High', 'Max']);

    fireEvent.change(select, { target: { value: 'max' } });
    expect(screen.getByTestId('inline-model-switcher-popover')).toBeTruthy();
    expect(chipText()).toContain('Max');
  });

  it('clears a variant that the destination model does not advertise', () => {
    render(
      <StatefulSwitcher
        initialConfig={{
          agentModels: {
            opencode: {
              model: 'opencode-go/deepseek-v4.1-flash',
              reasoning: 'low',
            },
          },
        }}
      />,
    );

    expect(chipText()).toContain('Low');
    openSwitcher();
    fireEvent.click(
      screen.getByTestId('inline-model-switcher-compact-model-opencode-go/plain'),
    );

    expect(chipText()).toContain('plain');
    expect(chipText()).not.toContain('Low');
    expect(screen.queryByTestId('inline-model-switcher-popover')).toBeNull();
  });

  it('does not leak a dormant daemon variant into the BYOK chip', () => {
    render(
      <StatefulSwitcher
        initialConfig={{
          mode: 'api',
          apiKey: 'sk-test',
          model: 'claude-sonnet-4-5',
          agentModels: {
            opencode: {
              model: 'opencode-go/deepseek-v4.1-flash',
              reasoning: 'high',
            },
          },
        }}
      />,
    );

    expect(chipText()).toContain('claude-sonnet-4-5');
    expect(chipText()).not.toContain('High');
  });

  it('keeps a variant that the destination model advertises', () => {
    render(
      <StatefulSwitcher
        initialConfig={{
          agentModels: {
            opencode: {
              model: 'opencode-go/deepseek-v4.1-flash',
              reasoning: 'high',
            },
          },
        }}
      />,
    );

    openSwitcher();
    fireEvent.click(
      screen.getByTestId(
        'inline-model-switcher-compact-model-opencode-go/deepseek-v4-pro',
      ),
    );

    expect(variantSelect('inline-model-switcher-compact-variant').value).toBe('high');
    expect(chipText()).toContain('High');
  });
});
