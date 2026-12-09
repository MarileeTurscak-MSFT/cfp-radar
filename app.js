"use strict";

const icons = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  bookmark: '<path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M8 15h2M14 15h2"/>',
  sparkles: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5ZM20 2v4M18 4h4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M5 6h14M5 18h14"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  list: '<path d="M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>'
};
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || ""}</svg>`;
const escapeHTML = (text) => String(text).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
const data = window.CFP_CONFERENCES;
const STORAGE_KEY = "cfp-radar.tracking.v1";
const progressOptions = ["Not started", "Drafting", "Submitted", "Accepted", "Declined"];
const state = { page: "discover", search: "", topic: "", microsoft: false, status: "all", soon: false, sort: "deadline", view: "grid" };
let tracking = {};
let toastTimer;
let storageError = "";
let visibleConferences = [];

function readTracking() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid tracking data");
    const restored = {};
    for (const conference of data) {
      const value = parsed[conference.id];
      if (value === undefined) continue;
      if (!value || typeof value !== "object" || typeof value.saved !== "boolean" ||
          !progressOptions.includes(value.progress) || typeof value.notes !== "string") {
        throw new Error("Invalid conference tracking entry");
      }
      restored[conference.id] = { saved: value.saved, progress: value.progress, notes: value.notes };
    }
    tracking = restored;
  } catch (error) {
    storageError = "Your saved tracking could not be loaded. Existing browser data has not been overwritten. This session's edits will not be saved; check browser storage permissions or restore your browser data.";
    console.error("Security Conference CFPs could not load browser tracking:", error);
  }
}

function persist(next) {
  if (storageError) {
    toast("Tracking is unavailable. Your changes could not be saved.");
    return false;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    tracking = next;
    return true;
  } catch (error) {
    console.error("Security Conference CFPs could not save browser tracking:", error);
    $("#storage-warning").textContent = "Your changes could not be saved. Browser storage may be disabled or full. Existing saved tracking is unchanged.";
    $("#storage-warning").hidden = false;
    toast("Could not save. Check browser storage permissions.");
    return false;
  }
}

function trackFor(id) {
  return tracking[id] || { saved: false, progress: "Not started", notes: "" };
}

function dateInZone(date, timezone) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (type) => parts.find((value) => value.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function getStatus(conference, now = new Date()) {
  const today = dateInZone(now, conference.timezone);
  if (conference.end && today > conference.end) return "past";
  if (conference.deadline && now > new Date(conference.deadline)) return "closed";
  if (!conference.deadline && conference.deadlineDate && today > conference.deadlineDate) return "closed";
  if (conference.cfpStatus === "open" && !conference.deadlineDate &&
      now - new Date(`${conference.reviewed}T00:00:00Z`) > 30 * 86400000) return "recheck";
  if (conference.cfpStatus === "upcoming" && conference.cfpOpensBy && today > conference.cfpOpensBy) return "recheck";
  return conference.cfpStatus;
}

function daysLeft(conference, now = new Date()) {
  if (!conference.deadlineDate) return null;
  return Math.round((Date.parse(`${conference.deadlineDate}T00:00:00Z`) - Date.parse(`${dateInZone(now, conference.timezone)}T00:00:00Z`)) / 86400000);
}

const statusNames = { open: "CFP open", upcoming: "Upcoming CFP", closed: "CFP closed", unknown: "CFP unverified", recheck: "Recheck CFP", past: "Past event" };
function formatDate(value, year = false) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
}
function eventDate(conference) {
  if (!conference.start || !conference.end) return "Next dates not announced";
  const start = formatDate(conference.start);
  const end = formatDate(conference.end);
  return `${start}${conference.start !== conference.end ? ` – ${end}` : ""}, ${conference.end.slice(0, 4)}`;
}
function deadlineText(conference) {
  if (conference.deadlineDate) return formatDate(conference.deadlineDate, true);
  return { "blackhat-2027": "Mar 2027 · TBA" }[conference.id] || (conference.cfpStatus === "closed" ? "Closed" : "Not announced");
}
function msLogo() {
  return '<span class="ms-logo small" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
}
function badge(conference) {
  const status = getStatus(conference);
  return `<span class="badge ${status}">${statusNames[status]}</span>`;
}
function card(conference) {
  const saved = trackFor(conference.id);
  const days = daysLeft(conference);
  const urgent = getStatus(conference) === "open" && days !== null && days >= 0 && days <= 30;
  const remaining = days === 0 ? "Today" : `${days}d left`;
  return `<article class="conference-card" data-id="${conference.id}">
    <div class="card-top"><div class="conference-logo ${conference.color}" aria-hidden="true">${conference.monogram}</div><div class="card-top-actions">${badge(conference)}<button class="icon-button save-button ${saved.saved ? "saved" : ""}" data-save="${conference.id}" aria-label="${saved.saved ? "Remove" : "Save"} ${escapeHTML(conference.name)}${saved.saved ? " from" : " to"} shortlist" aria-pressed="${saved.saved}">${icon("bookmark")}</button></div></div>
    <div class="card-edition">${escapeHTML(conference.edition)}</div>
    <h3 class="card-title"><button data-detail="${conference.id}">${escapeHTML(conference.name)}</button></h3>
    <div class="card-location">${icon("pin")}${escapeHTML(conference.location)}<span aria-hidden="true">·</span> United States</div>
    <p class="card-description">${escapeHTML(conference.description)}</p>
    <div class="tags">${conference.tags.slice(0, 3).map((tag) => `<span class="tag">${escapeHTML(tag)}</span>`).join("")}</div>
    ${conference.microsoft ? `<div class="ms-connection">${msLogo()}${escapeHTML(conference.microsoft)}</div>` : ""}
    <div class="card-dates"><div class="date-row"><span class="date-caption">${icon("calendar")}Conference</span><span class="date-value">${eventDate(conference)}</span></div><div class="date-row"><span class="date-caption">${icon("clock")}CFP deadline</span><span class="date-value ${urgent ? "urgent" : ""}">${deadlineText(conference)}${urgent ? `<span class="deadline-left">${remaining}</span>` : ""}</span></div></div>
    <div class="card-footer"><span class="${saved.progress !== "Not started" ? "progress-label" : ""}">${saved.progress !== "Not started" ? escapeHTML(saved.progress) : `Reviewed ${formatDate(conference.reviewed)}`}</span><button data-detail="${conference.id}">View CFP details <span aria-hidden="true">↗</span></button></div>
  </article>`;
}

function compareConferences(a, b) {
  if (state.sort === "name") return a.name.localeCompare(b.name);
  if (state.sort === "event") return (a.start || "9999").localeCompare(b.start || "9999") || a.name.localeCompare(b.name);
  const rank = (conference) => {
    const status = getStatus(conference);
    if (status === "open") return conference.deadlineDate ? 0 : 1;
    if (status === "upcoming") return 2;
    if (status === "unknown" || status === "recheck") return 3;
    return 4;
  };
  return rank(a) - rank(b) ||
    (a.deadlineDate || "9999").localeCompare(b.deadlineDate || "9999") || a.name.localeCompare(b.name);
}

function resetFilters() {
  Object.assign(state, { search: "", topic: "", microsoft: false, status: "all", soon: false });
  render();
}

function render() {
  const now = new Date();
  const open = data.filter((conference) => getStatus(conference, now) === "open");
  const soon = open.filter((conference) => daysLeft(conference, now) !== null && daysLeft(conference, now) >= 0 && daysLeft(conference, now) <= 30);
  $("#stat-all").textContent = data.length;
  $("#stat-open").textContent = open.length;
  $("#stat-soon").textContent = soon.length;
  $("#nav-total").textContent = data.length;
  $("#nav-saved").textContent = data.filter((conference) => trackFor(conference.id).saved).length;
  const pageTitles = {
    discover: ["Discover", "Security Conference CFPs", "Track U.S. cybersecurity conference calls for papers and speakers, submission deadlines, and your proposals.", "Conference CFPs"],
    saved: ["My shortlist", "Saved conferences", "Review the conferences you saved, update your proposal status, and keep submission notes.", "Your saved conferences"],
    deadlines: ["Deadline planner", "CFP submission deadlines", "Review published deadlines. Listings without a confirmed deadline are marked separately.", "Conference deadlines"]
  };
  const [breadcrumb, title, description, collection] = pageTitles[state.page];
  $("#breadcrumb").textContent = breadcrumb;
  $("#page-title").textContent = title;
  $("#page-description").textContent = description;
  $("#collection-title").firstChild.textContent = `${collection} `;
  $$(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.page === state.page);
    if (button.dataset.page === state.page) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  $$(".focus-item").forEach((button) => button.classList.toggle("active", button.dataset.focus === state.topic));
  $("#search").value = state.search;
  $("#topic").value = state.topic;
  $("#microsoft-filter").checked = state.microsoft;
  $("#sort").value = state.sort;
  $("#storage-warning").hidden = !storageError && !$("#storage-warning").textContent;
  if (storageError) $("#storage-warning").textContent = storageError;
  const query = state.search.trim().toLowerCase();
  const base = data.filter((conference) => {
    if (state.page === "saved" && !trackFor(conference.id).saved) return false;
    const searchable = [conference.name, conference.edition, conference.location, conference.venue, conference.description, conference.microsoft || "", ...conference.tags].join(" ").toLowerCase();
    return (!query || query.split(/\s+/).every((term) => searchable.includes(term))) && (!state.topic || conference.tags.includes(state.topic)) && (!state.microsoft || Boolean(conference.microsoft));
  });
  const matchesStatus = (conference, status) => {
    const current = getStatus(conference, now);
    if (status === "unverified") return current === "unknown" || current === "recheck";
    if (status === "closed") return current === "closed" || current === "past";
    return status === "all" || current === status;
  };
  $$(".status-tabs button").forEach((button) => {
    const status = button.dataset.status;
    $(`#tab-${status}`).textContent = base.filter((conference) => matchesStatus(conference, status)).length;
    const selected = state.status === status;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", selected);
  });
  visibleConferences = base.filter((conference) => matchesStatus(conference, state.status) && (!state.soon || soon.includes(conference))).sort(compareConferences);
  if (state.page === "deadlines" && state.sort === "deadline") {
    visibleConferences.sort((a, b) => {
      const key = (conference) => getStatus(conference, now) === "open" && conference.deadlineDate ? `0${conference.deadlineDate}` :
        conference.deadlineDate ? `2${conference.deadlineDate}` : `1${conference.name}`;
      return key(a).localeCompare(key(b));
    });
  }
  $("#result-count").textContent = visibleConferences.length;
  const hasFilters = Boolean(state.search || state.topic || state.microsoft || state.status !== "all" || state.soon);
  $("#active-filters").hidden = !hasFilters;
  $("#filter-summary").textContent = [state.search && `Search: ${state.search}`, state.topic, state.microsoft && "Microsoft-related", state.status !== "all" && `Status: ${state.status}`, state.soon && "Closing within 30 days"].filter(Boolean).join(" · ");
  const list = state.view === "list" || state.page === "deadlines";
  $("#conference-grid").classList.toggle("list", list);
  $("#grid-view").classList.toggle("selected", !list);
  $("#grid-view").setAttribute("aria-pressed", !list);
  $("#list-view").classList.toggle("selected", list);
  $("#list-view").setAttribute("aria-pressed", list);
  $("#conference-grid").innerHTML = (state.page === "deadlines" && visibleConferences.length ? '<p class="planner-intro">Only published dates can be exported. Calls without an exact deadline need a manual check; closed calls are retained for context.</p>' : "") + visibleConferences.map(card).join("");
  $("#empty-state").hidden = visibleConferences.length > 0;
  const emptySaved = state.page === "saved" && !data.some((conference) => trackFor(conference.id).saved);
  $("#empty-title").textContent = emptySaved ? "No saved conferences" : "No matching conferences";
  $("#empty-description").textContent = emptySaved ? "Use the bookmark button on a conference to save it here." : "Try a different search or clear your filters.";
  $("#empty-reset").textContent = emptySaved ? "Browse conferences" : "Clear filters";
}

function toggleSave(id) {
  const current = trackFor(id);
  if (persist({ ...tracking, [id]: { ...current, saved: !current.saved } })) {
    render();
    toast(current.saved ? "Removed from your shortlist." : "Saved to your shortlist.");
    const button = $(`[data-save="${id}"]`);
    if (button) button.focus({ preventScroll: true });
  }
}

function showDetails(id) {
  const conference = data.find((item) => item.id === id);
  if (!conference) return;
  const saved = trackFor(id);
  const status = getStatus(conference);
  $("#detail-content").innerHTML = `<div class="dialog-heading"><div><div class="conference-logo ${conference.color}" aria-hidden="true">${conference.monogram}</div><div class="eyebrow">${escapeHTML(conference.edition)}</div><h2 id="detail-title">${escapeHTML(conference.name)}</h2><div class="card-location">${icon("pin")}${escapeHTML(conference.venue)} · ${escapeHTML(conference.location)}</div></div><button class="icon-button close-dialog" aria-label="Close conference details">${icon("close")}</button></div>
    <div class="detail-body">${badge(conference)}<p style="margin-top:16px">${escapeHTML(conference.description)}</p>
    <div class="detail-metadata"><div><span>Conference dates</span><strong>${eventDate(conference)}</strong></div><div><span>CFP window</span><strong>${escapeHTML(conference.window)}</strong></div><div><span>Published deadline</span><strong>${escapeHTML(conference.deadlineLabel)}</strong></div>${conference.microsoft ? `<div><span>Microsoft connection</span><strong>${escapeHTML(conference.microsoft)}</strong></div>` : ""}</div>
    <h3>Submission details</h3><p>${escapeHTML(conference.note)}</p>
    ${status === "recheck" ? '<div class="notice warning">This undated call was reviewed more than 30 days ago. Check the organizer before preparing a submission.</div>' : ""}
    <div class="detail-buttons"><a class="button primary" href="${escapeHTML(conference.cfpUrl)}" target="_blank" rel="noopener noreferrer">${status === "open" ? "Visit submission page" : "Check official CFP page"} ↗</a><a class="button secondary" href="${escapeHTML(conference.url)}" target="_blank" rel="noopener noreferrer">Conference website ↗</a></div>
    <div class="detail-tracking"><h3>Your submission</h3><form id="tracking-form" data-id="${id}"><label for="proposal-progress">Proposal progress</label><select id="proposal-progress">${progressOptions.map((option) => `<option${option === saved.progress ? " selected" : ""}>${option}</option>`).join("")}</select><label for="proposal-notes">Private notes</label><textarea id="proposal-notes" maxlength="10000" placeholder="Talk ideas, co-speakers, proposal links, next steps...">${escapeHTML(saved.notes)}</textarea><label class="tracking-save-label"><input type="checkbox" id="detail-saved"${saved.saved ? " checked" : ""}> Keep in my shortlist</label><button class="button primary" type="submit">Save notes and progress</button><small>Saved only in this browser when you press Save. Nothing is uploaded.</small></form></div>
    <h3>Sources</h3><ul class="sources-list">${conference.sources.map((source) => `<li><a href="${escapeHTML(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(source.label)} ↗</a></li>`).join("")}</ul><div class="reviewed">Sources checked ${formatDate(conference.reviewed, true)}. Not updated automatically. Confirm details with the organizer.</div></div>`;
  $("#detail-dialog").showModal();
}

function toast(message) {
  clearTimeout(toastTimer);
  $("#toast").textContent = message;
  $("#toast").hidden = false;
  toastTimer = setTimeout(() => { $("#toast").hidden = true; }, 4200);
}

function escapeCalendar(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
}

function foldCalendarLine(line) {
  const encoder = new TextEncoder();
  const lines = [];
  let segment = "";
  let bytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (bytes + size > 75) {
      lines.push(segment);
      segment = " ";
      bytes = 1;
    }
    segment += character;
    bytes += size;
  }
  lines.push(segment);
  return lines.join("\r\n");
}

function buildCalendar(conferences, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const events = conferences.filter((conference) => getStatus(conference, now) === "open" && conference.deadlineDate);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Security Conference CFPs//US Security Conference Deadlines//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Security Conference CFPs"];
  for (const conference of events) {
    lines.push("BEGIN:VEVENT", `UID:${conference.id}-cfp@cfpradar.local`, `DTSTAMP:${stamp}`);
    if (conference.deadline) {
      const start = new Date(conference.deadline);
      const end = new Date(start.getTime() + 60000);
      const calendarTime = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
      lines.push(`DTSTART:${calendarTime(start)}`, `DTEND:${calendarTime(end)}`);
    } else {
      const nextDay = new Date(`${conference.deadlineDate}T12:00:00Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${conference.deadlineDate.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${nextDay.toISOString().slice(0, 10).replace(/-/g, "")}`);
    }
    lines.push(`SUMMARY:${escapeCalendar(`CFP deadline: ${conference.name}`)}`,
      `DESCRIPTION:${escapeCalendar(`${conference.deadlineLabel}\nConfirm the organizer's cutoff before submitting.\n${conference.cfpUrl}\nSource review: ${conference.reviewed}.`)}`,
      `URL:${conference.cfpUrl}`, "BEGIN:VALARM", "TRIGGER:-P1D", "ACTION:DISPLAY", "DESCRIPTION:Conference CFP deadline is tomorrow", "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return { text: `${lines.map(foldCalendarLine).join("\r\n")}\r\n`, count: events.length };
}

function exportCalendar() {
  const calendar = buildCalendar(visibleConferences);
  if (!calendar.count) {
    toast("No known future CFP deadlines in these results. Try clearing filters.");
    return;
  }
  const url = URL.createObjectURL(new Blob([calendar.text], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "security-conference-cfps.ics";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(`Exported ${calendar.count} CFP deadline${calendar.count === 1 ? "" : "s"}. Undated and closed calls were excluded.`);
}

$$("[data-icon]").forEach((element) => { element.innerHTML = icon(element.dataset.icon); });
readTracking();
render();
$("#search").addEventListener("input", (event) => { state.search = event.target.value; render(); });
$("#topic").addEventListener("change", (event) => { state.topic = event.target.value; render(); });
$("#sort").addEventListener("change", (event) => { state.sort = event.target.value; render(); });
$("#microsoft-filter").addEventListener("change", (event) => { state.microsoft = event.target.checked; render(); });
$("#microsoft-hero").addEventListener("click", () => { state.page = "discover"; resetFilters(); state.microsoft = true; render(); $(".discovery").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" }); });
$("#grid-view").addEventListener("click", () => { state.view = "grid"; if (state.page === "deadlines") state.page = "discover"; render(); });
$("#list-view").addEventListener("click", () => { state.view = "list"; render(); });
$("#clear-filters").addEventListener("click", resetFilters);
$("#empty-reset").addEventListener("click", () => { if (state.page === "saved" && !data.some((conference) => trackFor(conference.id).saved)) state.page = "discover"; resetFilters(); });
$("#export-button").addEventListener("click", exportCalendar);
["#about-button", "#sources-button"].forEach((selector) => $(selector).addEventListener("click", () => $("#about-dialog").showModal()));
document.addEventListener("click", (event) => {
  const save = event.target.closest("[data-save]");
  const detail = event.target.closest("[data-detail]");
  const page = event.target.closest("[data-page]");
  const focus = event.target.closest("[data-focus]");
  const status = event.target.closest("[data-status]");
  const stat = event.target.closest("[data-stat]");
  if (save) toggleSave(save.dataset.save);
  if (detail) showDetails(detail.dataset.detail);
  if (page) { state.page = page.dataset.page; resetFilters(); }
  if (focus) { state.topic = state.topic === focus.dataset.focus ? "" : focus.dataset.focus; render(); }
  if (status) { state.status = status.dataset.status; state.soon = false; render(); }
  if (stat) {
    state.page = "discover";
    resetFilters();
    state.status = stat.dataset.stat === "all" ? "all" : "open";
    state.soon = stat.dataset.stat === "soon";
    render();
  }
  if (event.target.closest(".close-dialog")) event.target.closest("dialog").close();
});
document.addEventListener("submit", (event) => {
  if (event.target.id !== "tracking-form") return;
  event.preventDefault();
  const id = event.target.dataset.id;
  const next = { ...tracking, [id]: { saved: $("#detail-saved").checked, progress: $("#proposal-progress").value, notes: $("#proposal-notes").value } };
  if (persist(next)) { render(); toast("Your notes and progress are saved on this device."); }
});
document.addEventListener("keydown", (event) => {
  const editable = event.target.closest("input,textarea,select,[contenteditable]");
  if (event.key === "/" && !editable && !document.querySelector("dialog[open]")) { event.preventDefault(); $("#search").focus(); }
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });
window.addEventListener("storage", (event) => { if (event.key === STORAGE_KEY || event.key === null) { tracking = {}; storageError = ""; readTracking(); render(); } });
setInterval(render, 60000);
