// Keep the selected catalog key separate from typed search text. Only an
// explicit selection invokes onChoose; a keyboard dismissal never discards a tap.
const normalize = value => String(value ?? "").toLowerCase().normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").trim();

export function createPlaceIndex(rows, waypoints = {}, aliases = {}) {
  const options = [
    ...Object.entries(waypoints).map(([key, info]) => ({
      key, name: info.label, detail: info.previewOnly ? "Preview only" : "Mapped road approach", aliases: []
    })),
    ...rows.map((row, key) => ({
      key, name: row[0], detail: row[3] || "", aliases: aliases[row[0]] || []
    }))
  ].map(option => ({
    ...option, normalized: normalize(option.name),
    names: [option.name, ...(Array.isArray(option.aliases) ? option.aliases : [])].map(normalize)
  }));
  return query => {
    const q = normalize(query);
    if (!q) return options.filter(x => typeof x.key === "number").slice(0, 12);
    const tokens = q.split(/\s+/);
    const results = [];
    for (const o of options) {
      let score = Infinity;
      for (const n of o.names) {
        if (n === q) score = Math.min(score, 0);
        else if (n.startsWith(q)) score = Math.min(score, 1);
        else if (n.includes(q)) score = Math.min(score, 2);
        else if (tokens.every(t => n.includes(t))) score = Math.min(score, 3);
      }
      if (score !== Infinity) results.push({ o, score });
    }
    return results.sort((a,b) => a.score-b.score || a.o.normalized.localeCompare(b.o.normalized))
      .slice(0, 12).map(x => x.o);
  };
}

export function mountPlacePicker({ document, which, select, coordinates, find, onEdit, onChoose, hasSelection }) {
  const fieldset = select.closest("fieldset");
  const search = document.createElement("input");
  search.id = which + "-search";
  search.type = "search";
  search.className = "mm-place-search";
  search.setAttribute("aria-label", which === "from" ? "Search starting place" : "Search destination");
  search.placeholder = which === "from" ? "Search starting place" : "Search destination";
  search.autocomplete = "off";
  search.setAttribute("aria-controls", which + "-search-results");
  search.setAttribute("aria-expanded", "false");
  const results = document.createElement("div");
  results.id = which + "-search-results";
  results.className = "mm-place-results";
  results.setAttribute("role", "group");
  results.setAttribute("aria-label", which === "from" ? "Starting place options" : "Destination options");
  results.hidden = true;
  const details = document.createElement("details");
  details.className = "mm-advanced";
  const summary = document.createElement("summary");
  summary.textContent = "Coordinates or full place list";
  select.before(search, results, details);
  details.append(summary, select, coordinates);
  const close = () => {
    results.hidden = true;
    search.setAttribute("aria-expanded", "false");
  };
  const choose = (option, keyboard) => {
    onChoose(option.key);
    // Touch selection should not reopen the keyboard. For keyboard users, keep
    // focus in the input and close after the focus handler has run.
    if (keyboard) search.focus({ preventScroll: true });
    else search.blur();
    close();
  };
  const show = () => {
    results.replaceChildren();
    const matches = find(hasSelection() ? "" : search.value);
    if (!matches.length) {
      const msg = document.createElement("p");
      msg.textContent = "No matching place. Try a different name or pick on the map.";
      results.append(msg);
    }
    for (const option of matches) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = option.name;
      if (option.detail) {
        const detail = document.createElement("small");
        detail.textContent = option.detail;
        button.append(detail);
      }
      button.addEventListener("click", event => choose(option, event.detail === 0));
      results.append(button);
    }
    results.hidden = false;
    search.setAttribute("aria-expanded", "true");
  };
  search.addEventListener("input", () => { onEdit(); show(); });
  search.addEventListener("focus", () => {
    if (hasSelection()) search.select();
    show();
  });
  search.addEventListener("click", () => { if (results.hidden) show(); });
  search.addEventListener("keydown", event => {
    if (event.key === "Escape") { close(); return; }
    if (event.key === "ArrowDown" || event.key === "Enter") {
      if (event.key === "Enter" && results.hidden && hasSelection()) return;
      event.preventDefault();
      if (results.hidden) show();
      const buttons = [...results.querySelectorAll("button")];
      if (event.key === "Enter" && buttons.length === 1) buttons[0].click();
      else buttons[0]?.focus();
    }
  });
  results.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault(); search.focus({ preventScroll: true }); close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const buttons = [...results.querySelectorAll("button")];
      const current = buttons.indexOf(document.activeElement);
      const next = current + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) search.focus({ preventScroll: true });
      else buttons[Math.min(next, buttons.length - 1)]?.focus();
    }
  });
  // Mobile Safari can blur the search field with a null relatedTarget before
  // clicking a suggestion. Never remove the suggestion on blur. Dismiss only
  // on an explicit external pointer/focus, Escape, or selection.
  const outside = event => {
    if (!fieldset.contains(event.target) && event.target !== document.body) close();
  };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("focusin", outside);
  // A tap on the blank page should also dismiss; a body focus caused by native
  // keyboard dismissal should not.
  document.addEventListener("pointerdown", event => {
    if (event.target === document.body) close();
  }, true);
  return { search, close };
}
