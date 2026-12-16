const $ = (id) => document.getElementById(id);
let friends = {};
let networkLinks = {};
let accountKey = "ova-network-local";
let ready = false;
let cloud = null;
let unsubscribe = null;
let generation = 0;
let busy = false;
let selectedFriendId = null;
let selectedLocation = null;
let locationRequest = null;
const CHANNELS = ["WeChat", "Instagram", "WhatsApp", "Phone"];
const networkMap = createNetworkMap((id) => {
  selectedFriendId = id;
  renderDetails();
  networkMap.highlight(id);
});

function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function dayNumber(value) {
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
}
function daysToContact(friend) {
  if (!Number(friend.interval)) return Infinity;
  if (!friend.lastContact) return 0;
  return dayNumber(friend.lastContact) + Number(friend.interval) - dayNumber(dateKey());
}
function birthdayDays(friend) {
  try { return friend.birthday ? birthdayDaysAway(friend.birthday) : Infinity; }
  catch { return Infinity; }
}
function prettyDate(value) {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
function cache() {
  try {
    localStorage.setItem(accountKey, JSON.stringify(friends));
    localStorage.setItem(`${accountKey}-links`, JSON.stringify(networkLinks));
  }
  catch { $("accountStatus").textContent = "Browser storage unavailable"; }
}
function readCache() {
  try { return JSON.parse(localStorage.getItem(accountKey) || "{}"); }
  catch { return {}; }
}
function textElement(tag, text, className) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}
function connectionKey(a, b) { return [a, b].sort().join("~"); }
function locationIdentity(friend) {
  const location = friend.location;
  if (!location) return "";
  return (location.name ? `${location.name}|${location.country || ""}` : location.label || `${location.latitude},${location.longitude}`).trim().toLowerCase();
}
function locationNameColor(friend) {
  const key = locationIdentity(friend);
  if (!key) return "#776c76";
  // Fixed hashing keeps a city's color stable across searches, reloads and devices.
  const palette = ["#367568", "#456aa0", "#7953a0", "#916224", "#317b89", "#895b78", "#637a32", "#595da1", "#986234", "#386e58", "#735b87", "#486c7c"];
  let hash = 0;
  for (const char of key) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
  return palette[hash % palette.length];
}
function friendGroups(friend) { return Array.isArray(friend.groups) ? friend.groups : []; }
function connectedIds(id) {
  return Object.values(networkLinks).filter((link) => link && (link.a === id || link.b === id))
    .map((link) => link.a === id ? link.b : link.a).filter((other) => friends[other]);
}
function visibleConnections(visible, includeGroups) {
  const ids = new Set(visible.map((friend) => friend.id));
  const result = new Map();
  Object.values(networkLinks).forEach((link) => {
    if (link && link.a !== link.b && ids.has(link.a) && ids.has(link.b)) {
      const id = connectionKey(link.a, link.b);
      result.set(id, { ...link, id, group: "" });
    }
  });
  if (includeGroups) {
    const groups = new Map();
    visible.forEach((friend) => friendGroups(friend).forEach((group) => {
      const key = group.toLowerCase();
      if (!groups.has(key)) groups.set(key, { name: group, members: [] });
      groups.get(key).members.push(friend.id);
    }));
    groups.forEach(({ name, members }) => {
      members.sort();
      // A simple chain keeps larger groups readable instead of drawing every pair.
      for (let i = 1; i < members.length; i++) {
        const a = members[i - 1], b = members[i], id = connectionKey(a, b);
        if (!result.has(id)) result.set(id, { id, a, b, group: name });
      }
    });
  }
  return [...result.values()];
}
function render() {
  $("addFriend").disabled = !ready || busy;
  const all = Object.values(friends).filter((friend) => friend && friend.id && friend.name);
  const selectedGroup = $("groupFilter").value;
  const groupNames = [...new Map(all.flatMap(friendGroups).map((group) => [group.toLowerCase(), group])).values()].sort();
  $("groupFilter").replaceChildren(new Option("All groups", ""), ...groupNames.map((group) => new Option(group, group.toLowerCase())));
  $("groupFilter").value = groupNames.some((group) => group.toLowerCase() === selectedGroup) ? selectedGroup : "";
  const due = all.filter((friend) => daysToContact(friend) <= 0).length;
  const birthdays = all.filter((friend) => birthdayDays(friend) < 30).length;
  $("overview").textContent = `${all.length} friends · ${due} to connect with · ${birthdays} upcoming birthdays`;
  const query = $("search").value.trim().toLowerCase();
  const filter = $("filter").value;
  const visible = all.filter((friend) => [friend.name, friend.contact, friend.notes, friend.location?.label, ...(friend.channels || []), ...friendGroups(friend)].join(" ").toLowerCase().includes(query))
    .filter((friend) => !$("groupFilter").value || friendGroups(friend).some((group) => group.toLowerCase() === $("groupFilter").value))
    .filter((friend) => filter === "due" ? daysToContact(friend) <= 0 : filter === "birthdays" ? birthdayDays(friend) < 30 : true)
    .sort((a, b) => {
      const aDays = filter === "birthdays" ? birthdayDays(a) : daysToContact(a);
      const bDays = filter === "birthdays" ? birthdayDays(b) : daysToContact(b);
      return (aDays === bDays ? 0 : aDays - bDays) || a.name.localeCompare(b.name);
    });
  $("friends").replaceChildren();
  networkMap.update(visible);
  const locations = new Map();
  visible.forEach((friend) => {
    const key = locationIdentity(friend);
    if (!locations.has(key)) locations.set(key, friend);
  });
  $("locationColors").replaceChildren();
  [...locations.values()].sort((a, b) => (a.location?.name || "").localeCompare(b.location?.name || "")).forEach((friend) => {
    const label = textElement("span", friend.location?.name || friend.location?.label || "Unplaced");
    label.style.color = locationNameColor(friend);
    label.title = friend.location?.label || "No location set";
    $("locationColors").append(label);
  });
  renderDetails();
  if (!visible.length) $("friends").append(textElement("p", all.length ? "No matching friends." : "No friends yet.", "empty"));
  for (const friend of visible) {
    $("friends").append(friendRow(friend));
  }
}
function friendRow(friend) {
    const row = textElement("article", "", "friend");
    row.style.setProperty("--location-name-color", locationNameColor(friend));
    row.append(textElement("span", friend.name.trim().slice(0, 1).toUpperCase(), "initial"));
    const info = document.createElement("div");
    info.append(textElement("h2", friend.name));
    if (friend.location) info.append(textElement("p", friend.location.label, "friend-location"));
    if (friend.channels?.length) info.append(textElement("p", friend.channels.join(" · "), "friend-channels"));
    if (friendGroups(friend).length) info.append(textElement("p", `Groups: ${friendGroups(friend).join(", ")}`));
    const connections = connectedIds(friend.id);
    if (connections.length) info.append(textElement("p", `Knows: ${connections.map((id) => friends[id].name).join(", ")}`));
    if (friend.contact) info.append(textElement("p", friend.contact));
    if (friend.notes) info.append(textElement("p", friend.notes, "note"));
    if (birthdayDays(friend) !== Infinity) {
      const next = nextBirthdayDate(friend.birthday);
      const days = birthdayDays(friend);
      const lunar = friend.birthday.calendar === "lunar";
      info.append(textElement("p", `${lunar ? "Lunar birthday" : "Birthday"} · ${friend.birthday.birthDate}${friend.birthday.leapMonth ? " (leap)" : ""} · Next ${prettyDate(dateKey(next))} · ${days === 0 ? "Today" : `in ${days} days`}`, "birthday"));
    }
    const remaining = daysToContact(friend);
    const timing = remaining === Infinity ? "No check-in schedule" : !friend.lastContact ? "Ready for a first check-in" : remaining < 0 ? `${Math.abs(remaining)} days overdue` : remaining === 0 ? "Time to connect today" : `Connect in ${remaining} days`;
    info.append(textElement("p", `${timing}${friend.lastContact ? ` · Last connected ${prettyDate(friend.lastContact)}` : ""}`, remaining <= 0 ? "due" : ""));
    row.append(info);
    const actions = textElement("div", "", "actions");
    const connected = textElement("button", friend.lastContact === dateKey() ? "Connected today" : "Connect today");
    connected.disabled = !ready || busy || friend.lastContact === dateKey();
    connected.addEventListener("click", async () => {
      try { await saveRecord({ ...friend, lastContact: dateKey() }); }
      catch (error) { $("message").textContent = error.message; }
    });
    const edit = textElement("button", "Edit");
    edit.disabled = !ready || busy;
    edit.setAttribute("aria-label", `Edit ${friend.name}`);
    edit.addEventListener("click", () => openEditor(friend));
    actions.append(connected, edit);
    row.append(actions);
    return row;
}
function renderDetails() {
  const friend = friends[selectedFriendId];
  $("friendDetails").hidden = !friend;
  $("detailsContent").replaceChildren();
  if (friend) $("detailsContent").append(friendRow(friend));
  else selectedFriendId = null;
  networkMap.highlight(selectedFriendId);
}
function calendarFields() {
  const type = $("calendar").value;
  $("solarFields").hidden = type !== "solar";
  $("lunarFields").hidden = type !== "lunar";
  for (const id of ["birthDate", "birthYear", "birthMonth", "birthDay", "leapMonth"]) {
    const enabled = id === "birthDate" ? type === "solar" : type === "lunar";
    $(id).disabled = !enabled;
    $(id).required = enabled && id !== "leapMonth";
  }
}
function openEditor(friend = null) {
  $("friendForm").reset();
  $("friendId").value = friend?.id || "";
  $("editorTitle").textContent = friend ? "Edit friend" : "New friend";
  $("name").value = friend?.name || "";
  locationRequest?.abort();
  selectedLocation = friend?.location || null;
  $("locationSearch").value = "";
  $("locationResults").replaceChildren();
  $("locationStatus").textContent = "";
  renderLocationSelection();
  document.querySelectorAll('input[name="channels"]').forEach((input) => { input.checked = (friend?.channels || []).includes(input.value); });
  $("notes").value = friend?.notes || "";
  $("groups").value = friend ? friendGroups(friend).join(", ") : "";
  const connected = new Set(friend ? connectedIds(friend.id) : []);
  $("connectionOptions").replaceChildren();
  Object.values(friends).filter((other) => other.id !== friend?.id).sort((a, b) => a.name.localeCompare(b.name)).forEach((other) => {
    const label = textElement("label", "", "checkbox");
    const input = document.createElement("input");
    input.type = "checkbox"; input.name = "connections"; input.value = other.id; input.checked = connected.has(other.id);
    label.append(input, document.createTextNode(other.name));
    $("connectionOptions").append(label);
  });
  if (!$("connectionOptions").childElementCount) $("connectionOptions").append(textElement("small", "No other friends yet."));
  $("interval").value = String(friend?.interval ?? 30);
  $("lastContact").value = friend?.lastContact || "";
  $("lastContact").max = dateKey();
  $("calendar").value = friend?.birthday?.calendar || "none";
  if (friend?.birthday) {
    const [year, month, day] = friend.birthday.birthDate.split("-");
    $("birthDate").value = friend.birthday.birthDate;
    $("birthYear").value = year;
    $("birthMonth").value = Number(month);
    $("birthDay").value = Number(day);
    $("leapMonth").checked = friend.birthday.leapMonth;
  }
  calendarFields();
  $("deleteFriend").hidden = !friend;
  $("formError").textContent = "";
  $("editor").showModal();
  $("name").focus();
}
async function saveRecord(friend, remove = false, connections = null) {
  if (!ready || busy) throw new Error("Please wait for your account to finish syncing.");
  busy = true;
  $("saveFriend").disabled = true;
  $("deleteFriend").disabled = true;
  const session = generation;
  const linkUpdates = {};
  if (remove || connections !== null) {
    const desired = new Set(remove ? [] : connections.filter((id) => id !== friend.id && friends[id]));
    Object.entries(networkLinks).forEach(([key, link]) => {
      if (link && (link.a === friend.id || link.b === friend.id) && !desired.has(link.a === friend.id ? link.b : link.a)) linkUpdates[key] = null;
    });
    desired.forEach((other) => {
      const [a, b] = [friend.id, other].sort();
      linkUpdates[connectionKey(a, b)] = { a, b };
    });
  }
  render();
  try {
    if (cloud) {
      // Write only this friend's map entry; agenda fields and other friends are untouched.
      const patch = { networkFriends: { [friend.id]: remove ? cloud.deleteField() : friend } };
      if (Object.keys(linkUpdates).length) patch.networkLinks = Object.fromEntries(Object.entries(linkUpdates).map(([id, value]) => [id, value || cloud.deleteField()]));
      await cloud.setDoc(cloud.ref, patch, { merge: true });
    }
    if (session !== generation) throw new Error("Account changed. Please reopen the friend.");
    if (remove) delete friends[friend.id];
    else friends[friend.id] = friend;
    Object.entries(linkUpdates).forEach(([id, value]) => { if (value) networkLinks[id] = value; else delete networkLinks[id]; });
    cache();
    $("message").textContent = remove ? "Friend deleted." : "Saved.";
  } catch (error) {
    throw new Error(`Could not save. ${error.message}`);
  } finally {
    busy = false;
    $("saveFriend").disabled = false;
    $("deleteFriend").disabled = false;
    render();
  }
}
$("friendForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("formError").textContent = "";
  const name = $("name").value.trim();
  if (!name) { $("formError").textContent = "Enter a name."; return; }
  let birthday = null;
  const calendar = $("calendar").value;
  if (calendar !== "none") {
    let birthDate = $("birthDate").value;
    const leapMonth = calendar === "lunar" && $("leapMonth").checked;
    if (calendar === "lunar") {
      const year = Number($("birthYear").value), month = Number($("birthMonth").value), day = Number($("birthDay").value);
      try { Lunar.fromYmd(year, leapMonth ? -month : month, day); }
      catch { $("formError").textContent = "That lunar date does not exist. Check the year, month, day, and leap month."; return; }
      birthDate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    birthday = { birthDate, calendar, leapMonth };
  }
  const id = $("friendId").value || crypto.randomUUID();
  const groups = [...new Map($("groups").value.split(",").map((group) => group.trim()).filter(Boolean).map((group) => [group.toLowerCase(), group])).values()];
  const connections = [...document.querySelectorAll('input[name="connections"]:checked')].map((input) => input.value);
  try {
    await saveRecord({ id, name, contact: friends[id]?.contact || "", location: selectedLocation, channels: [...document.querySelectorAll('input[name="channels"]:checked')].map((input) => input.value).filter((channel) => CHANNELS.includes(channel)), groups, notes: $("notes").value.trim(), interval: Number($("interval").value), lastContact: $("lastContact").value, birthday }, false, connections);
    $("editor").close();
  } catch (error) { $("formError").textContent = error.message; }
});
$("deleteFriend").addEventListener("click", async () => {
  const friend = friends[$("friendId").value];
  if (!friend || !confirm(`Delete ${friend.name} from Bubbly?`)) return;
  try { await saveRecord(friend, true); $("editor").close(); }
  catch (error) { $("formError").textContent = error.message; }
});
$("addFriend").addEventListener("click", () => openEditor());
$("closeEditor").addEventListener("click", () => $("editor").close());
$("calendar").addEventListener("change", calendarFields);
$("search").addEventListener("input", render);
$("filter").addEventListener("change", render);
$("groupFilter").addEventListener("change", render);
$("showGroupLinks").addEventListener("change", render);
$("closeDetails").addEventListener("click", () => {
  selectedFriendId = null;
  renderDetails();
});
function setView(view) {
  $("mapSection").hidden = view !== "map";
  $("friends").hidden = view !== "list";
  $("mapView").setAttribute("aria-pressed", String(view === "map"));
  $("listView").setAttribute("aria-pressed", String(view === "list"));
}
$("mapView").addEventListener("click", () => setView("map"));
$("listView").addEventListener("click", () => setView("list"));
function renderLocationSelection() {
  $("locationSelected").textContent = selectedLocation?.label || "";
  $("clearLocation").hidden = !selectedLocation;
}
$("clearLocation").addEventListener("click", () => {
  selectedLocation = null;
  renderLocationSelection();
});
async function findLocation() {
  locationRequest?.abort();
  const query = $("locationSearch").value.trim();
  $("locationResults").replaceChildren();
  if (query.length < 2) { $("locationStatus").textContent = "Enter at least two characters."; return; }
  const request = new AbortController();
  locationRequest = request;
  $("locationStatus").textContent = "Finding locations...";
  const timeout = setTimeout(() => request.abort(), 12000);
  try {
    const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=8&language=en&format=json`, { signal: request.signal });
    if (!response.ok) throw new Error("Location search unavailable");
    const data = await response.json();
    if (locationRequest !== request) return;
    const matches = (data.results || []).filter((place) => Number.isFinite(place.latitude) && Number.isFinite(place.longitude));
    $("locationStatus").textContent = matches.length ? "" : "No locations found. Try a nearby city or another spelling.";
    for (const place of matches) {
      const label = [...new Set([place.name, place.admin1, place.country].filter(Boolean))].join(", ");
      const option = textElement("button", label);
      option.type = "button";
      option.addEventListener("click", () => {
        selectedLocation = { id: String(place.id), name: place.name, label, latitude: place.latitude, longitude: place.longitude, country: place.country || "" };
        $("locationSearch").value = "";
        $("locationResults").replaceChildren();
        $("locationStatus").textContent = "";
        renderLocationSelection();
      });
      $("locationResults").append(option);
    }
  } catch {
    if (locationRequest === request) $("locationStatus").textContent = "Location search unavailable. Try again, or save without a location.";
  } finally { clearTimeout(timeout); }
}
$("findLocation").addEventListener("click", findLocation);
$("locationSearch").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); findLocation(); } });
$("editor").addEventListener("close", () => { locationRequest?.abort(); locationRequest = null; });
window.addEventListener("focus", render);
setInterval(render, 60000);

async function initializeNetwork() {
  $("retry").hidden = true;
  const config = window.OVA_FIREBASE_CONFIG;
  if (!config?.apiKey || !config?.projectId) {
    friends = readCache();
    try { networkLinks = JSON.parse(localStorage.getItem(`${accountKey}-links`) || "{}"); } catch { networkLinks = {}; }
    ready = true;
    $("accountStatus").textContent = "Local mode";
    render();
    return;
  }
  try {
    const base = "https://www.gstatic.com/firebasejs/12.16.0";
    const [appApi, authApi, dbApi] = await Promise.all([import(`${base}/firebase-app.js`), import(`${base}/firebase-auth.js`), import(`${base}/firebase-firestore.js`)]);
    const app = appApi.getApps()[0] || appApi.initializeApp(config);
    authApi.onAuthStateChanged(authApi.getAuth(app), (user) => {
      generation++;
      ready = false;
      friends = {};
      networkLinks = {};
      selectedFriendId = null;
      cloud = null;
      if (unsubscribe) unsubscribe();
      if ($("editor").open) $("editor").close();
      if (!user) {
        $("accountStatus").textContent = "Signed out";
        $("message").replaceChildren(textElement("a", "Sign in on the agenda to open Bubbly."));
        $("message").firstChild.href = "index.html";
        render();
        return;
      }
      $("message").textContent = "";
      accountKey = `ova-network-${user.uid}`;
      $("accountStatus").textContent = "Loading Bubbly...";
      cloud = { ...dbApi, ref: dbApi.doc(dbApi.getFirestore(app), "users", user.uid, "ova", "state") };
      unsubscribe = dbApi.onSnapshot(cloud.ref, { includeMetadataChanges: true }, (snapshot) => {
        friends = snapshot.data()?.networkFriends || {};
        networkLinks = snapshot.data()?.networkLinks || {};
        ready = !snapshot.metadata.fromCache;
        cache();
        $("accountStatus").textContent = snapshot.metadata.hasPendingWrites ? "Saving..." : snapshot.metadata.fromCache ? "Offline · cached view" : `Synced · ${user.email || "Account"}`;
        render();
      }, (error) => {
        ready = false;
        $("accountStatus").textContent = "Sync unavailable";
        $("message").textContent = error.message;
        $("retry").hidden = false;
        render();
      });
      render();
    });
  } catch (error) {
    $("accountStatus").textContent = "Connection unavailable";
    $("message").textContent = error.message;
    $("retry").hidden = false;
    render();
  }
}
$("retry").addEventListener("click", () => location.reload());
initializeNetwork();
