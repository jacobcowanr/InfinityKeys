"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { filterProviders, OTHER_PROVIDER, PROVIDERS } from "@/lib/providers";

type ProviderFieldProps = {
  value: string;
  onChange: (value: string) => void;
};

export function ProviderOptions({ names }: { names: readonly string[] }) {
  return (
    <ul className="provider-list" role="listbox" aria-label="Providers">
      {names.map((name) => (
        <li key={name} role="option" aria-selected="false">
          {name}
        </li>
      ))}
    </ul>
  );
}

export function ProviderField({ value, onChange }: ProviderFieldProps) {
  const listId = useId();
  const customId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [custom, setCustom] = useState(
    value && !PROVIDERS.includes(value as (typeof PROVIDERS)[number]) ? value : "",
  );
  const usingCustom = value === OTHER_PROVIDER || (custom.length > 0 && value === custom);

  const matches = useMemo(() => filterProviders(query), [query]);
  const optionId = (index: number) => `${listId}-opt-${index}`;

  // Keep the highlighted option visible while arrowing through a long list.
  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-opt-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);

  function openList() {
    // Start on the provider already chosen, so Enter never silently swaps it.
    const current = matches.indexOf(value);
    setActive(current >= 0 ? current : 0);
    setOpen(true);
  }

  function choose(name: string) {
    if (name === OTHER_PROVIDER) {
      onChange(custom.trim() || OTHER_PROVIDER);
    } else {
      setCustom("");
      onChange(name);
    }
    setQuery("");
    setOpen(false);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) openList();
      else setActive((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) openList();
      else setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter" && open && matches[active]) {
      event.preventDefault();
      choose(matches[active]);
    } else if (event.key === "Escape") {
      if (open) {
        // Close only the list; the surrounding dialog stays open.
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setQuery("");
      }
    } else if (event.key === "Tab") {
      setOpen(false);
      setQuery("");
    }
  }

  return (
    <div className="provider-field">
      <input
        id="entry-provider"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? optionId(active) : undefined}
        aria-describedby={`${listId}-hint`}
        value={open ? query : value === OTHER_PROVIDER ? "" : value}
        placeholder={value && !open ? value : "Search providers"}
        autoComplete="off"
        onClick={() => {
          if (!open) openList();
        }}
        onBlur={() => {
          setOpen(false);
          setQuery("");
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <span id={`${listId}-hint`} className="sr-only">
        Type to search, or press the down arrow to see every provider.
      </span>
      {open ? (
        <ul id={listId} className="provider-list" role="listbox" aria-label="Providers">
          {matches.length === 0 ? (
            <li className="provider-empty">No provider matches that search.</li>
          ) : (
            matches.map((name, index) => (
              <li key={name} role="presentation">
                <button
                  type="button"
                  role="option"
                  id={optionId(index)}
                  tabIndex={-1}
                  aria-selected={index === active}
                  className="provider-option"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(name)}
                >
                  {name}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
      {usingCustom || value === OTHER_PROVIDER ? (
        <>
          <label htmlFor={customId}>Provider name</label>
          <input
            id={customId}
            value={custom}
            maxLength={80}
            placeholder="Type the provider name"
            onChange={(event) => {
              setCustom(event.target.value);
              onChange(event.target.value.trim() || OTHER_PROVIDER);
            }}
          />
        </>
      ) : null}
    </div>
  );
}
