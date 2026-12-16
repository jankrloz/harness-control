import type { DiscoverResponse, DiscoverSkillEntry } from "@harness-control/server";
import { Check, ExternalLink, Flame, Plus, Search } from "lucide-react";
import { useId } from "react";

export interface DiscoverPageProps {
  readonly query: string;
  readonly mode: "trending" | "search";
  readonly data: DiscoverResponse | null;
  readonly loading: boolean;
  readonly onQueryChange: (query: string) => void;
  readonly onModeChange: (mode: "trending" | "search") => void;
  readonly onLoadDiscover: (q: string, mode: "trending" | "search") => Promise<void>;
  readonly onInstallTarget: (item: DiscoverSkillEntry) => void;
}

export function DiscoverPage({
  query,
  mode,
  data,
  loading,
  onQueryChange,
  onModeChange,
  onLoadDiscover,
  onInstallTarget,
}: DiscoverPageProps) {
  const discoverSearchId = useId();

  return (
    <>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          onModeChange("search");
          void onLoadDiscover(query, "search");
        }}
      >
        <label htmlFor={discoverSearchId} className="visually-hidden">
          Search skills.sh or npx skills
        </label>
        <input
          id={discoverSearchId}
          type="search"
          placeholder="Search skills.sh or npx skills (e.g. react, postgres, ui)..."
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          style={{ minWidth: 300 }}
        />
        <button type="submit" className="btn primary" disabled={loading}>
          <Search size={12} aria-hidden="true" />
          <span>{loading ? "Searching..." : "Search"}</span>
        </button>
        <div className="underline-tabs" role="group" aria-label="Discover mode">
          <button
            type="button"
            className="underline-tab"
            aria-pressed={mode === "trending"}
            onClick={() => {
              onModeChange("trending");
              void onLoadDiscover(query, "trending");
            }}
          >
            <Flame size={13} aria-hidden="true" />
            <span>Trending</span>
          </button>
          <button
            type="button"
            className="underline-tab"
            aria-pressed={mode === "search"}
            onClick={() => {
              onModeChange("search");
              void onLoadDiscover(query, "search");
            }}
          >
            <Search size={13} aria-hidden="true" />
            <span>Search</span>
          </button>
        </div>
      </form>

      {loading && !data && (
        <div className="panel" aria-busy="true" aria-label="Loading discover catalog">
          <div className="skeleton-row" />
          <div className="skeleton-row" />
          <div className="skeleton-row" />
        </div>
      )}

      {data && data.skills.length === 0 && (
        <div className="panel empty-state">
          <div>No skills found for &quot;{query || "agent"}&quot;.</div>
        </div>
      )}

      {data && data.skills.length > 0 && (
        <div className="discover-grid">
          {data.skills.map((item) => (
            <article key={item.id} className="discover-card">
              <div className="discover-card-head">
                <div>
                  <strong style={{ fontSize: 13.5 }}>{item.name}</strong>
                  <div className="mono" style={{ color: "var(--muted)" }}>
                    @{item.source}
                  </div>
                </div>
                {item.isInstalled ? (
                  <span className="badge ok">
                    <Check size={11} aria-hidden="true" />
                    <span>Installed</span>
                  </span>
                ) : (
                  <span className="badge">
                    {item.installs > 0 ? `${item.installs.toLocaleString()} installs` : "available"}
                  </span>
                )}
              </div>

              <div className="discover-card-foot">
                <a
                  href={item.skillsShUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn"
                  style={{ textDecoration: "none" }}
                >
                  <span>skills.sh</span>
                  <ExternalLink size={11} aria-hidden="true" />
                </a>
                <button type="button" className="btn primary" onClick={() => onInstallTarget(item)}>
                  <Plus size={12} aria-hidden="true" />
                  <span>Install</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
