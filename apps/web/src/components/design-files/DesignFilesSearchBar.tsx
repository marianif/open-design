import { RemixIcon } from '../RemixIcon';

interface Props {
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  inputRef: { current: HTMLInputElement | null };
  /** Every page match, before the 200-result display cap. */
  fileCount: number;
  capped: boolean;
}

/**
 * Project-wide page search. It lives above the scroll container so the query
 * and its result count stay visible while the card grid moves underneath.
 *
 * Only HTML pages participate: folders and the other file kinds are reachable
 * through the normal tabs, not through this field.
 */
export function DesignFilesSearchBar({
  value,
  onChange,
  onClear,
  inputRef,
  fileCount,
  capped,
}: Props) {
  const hasQuery = value.trim().length > 0;
  const countLabel = fileCount > 0
    ? `${fileCount} ${fileCount === 1 ? 'page' : 'pages'}`
    : 'No results';

  return (
    <div className="df-searchbar" role="search" data-testid="design-files-search">
      <RemixIcon name="search-line" size={15} className="df-searchbar-icon" />
      <input
        ref={inputRef}
        type="search"
        className="df-searchbar-input"
        data-testid="design-files-search-input"
        value={value}
        placeholder="Search pages…"
        aria-label="Search pages"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          onClear();
        }}
      />
      {hasQuery ? (
        <span
          className="df-searchbar-count"
          data-testid="design-files-search-count"
          aria-live="polite"
          title={capped ? `Showing the first ${fileCount} matches` : undefined}
        >
          {countLabel}
        </span>
      ) : null}
      {hasQuery ? (
        <button
          type="button"
          className="df-searchbar-clear"
          data-testid="design-files-search-clear"
          aria-label="Clear search"
          title="Clear search"
          onClick={() => {
            onClear();
            inputRef.current?.focus();
          }}
        >
          <RemixIcon name="close-line" size={14} />
        </button>
      ) : null}
    </div>
  );
}
