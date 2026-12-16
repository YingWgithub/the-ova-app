/* Dots use geographic coordinates; only name labels participate in force layout. */
function createNetworkMap(onSelect) {
  const svg = d3.select("#networkMap");
  const stage = svg.append("g");
  const geography = stage.append("g").attr("class", "geography");
  const linkLayer = stage.append("g").attr("class", "location-links");
  const nodeLayer = stage.append("g").attr("class", "friend-nodes");
  const unplacedLabel = stage.append("text").attr("class", "unplaced-label").text("UNPLACED");
  const countries = topojson.feature(window.OVA_WORLD, window.OVA_WORLD.objects.countries);
  // Quantization reverses a few tiny island rings in the 10m atlas. Without
  // correcting their winding, D3 fills the rest of the globe for those islands.
  for (const country of countries.features) {
    const polygons = country.geometry.type === "MultiPolygon" ? country.geometry.coordinates : [country.geometry.coordinates];
    for (const rings of polygons) {
      if (d3.geoArea({ type: "Polygon", coordinates: rings }) > 2 * Math.PI) rings.forEach((ring) => ring.reverse());
    }
  }
  const projection = d3.geoNaturalEarth1();
  const path = d3.geoPath(projection);
  let simulation, width = 1100, height = 600, current = [], selectedId = null;
  const positions = new Map();
  const zoom = d3.zoom().scaleExtent([0.7, 24]).on("zoom", (event) => stage.attr("transform", event.transform));
  svg.call(zoom).on("dblclick.zoom", null);
  document.getElementById("zoomIn").onclick = () => svg.transition().duration(200).call(zoom.scaleBy, 1.4);
  document.getElementById("zoomOut").onclick = () => svg.transition().duration(200).call(zoom.scaleBy, 1 / 1.4);
  document.getElementById("resetMap").onclick = () => {
    positions.clear();
    svg.transition().duration(200).call(zoom.transform, d3.zoomIdentity);
    update(current);
  };
  function locationKey(location) {
    return `${location.latitude},${location.longitude}`;
  }
  function hasLocation(friend) {
    return friend.location && Number.isFinite(friend.location.latitude) && Number.isFinite(friend.location.longitude)
      && Math.abs(friend.location.latitude) <= 90 && Math.abs(friend.location.longitude) <= 180;
  }
  function wrapName(name) {
    const lines = [];
    let line = "";
    for (const word of name.split(/\s+/)) {
      if (line && `${line} ${word}`.length > 19) { lines.push(line); line = ""; }
      line += `${line ? " " : ""}${word}`;
      while (line.length > 22) { lines.push(line.slice(0, 19)); line = line.slice(19); }
    }
    if (line) lines.push(line);
    return lines;
  }
  function highlight(id) {
    selectedId = id;
    nodeLayer.selectAll(".friend-node").classed("selected", (node) => node.id === id);
    linkLayer.selectAll("line").classed("selected", (link) => link.target.id === id || link.source.id === id);
  }
  function update(friends) {
    current = friends;
    simulation?.stop();
    const hubs = new Map();
    const unknown = friends.filter((friend) => !hasLocation(friend));
    const nodes = friends.map((friend) => {
      let anchor;
      if (hasLocation(friend)) {
        const key = locationKey(friend.location);
        if (!hubs.has(key)) {
          const [x, y] = projection([friend.location.longitude, friend.location.latitude]);
          hubs.set(key, { id: key, x, y, name: friend.location.name || friend.location.label });
        }
        anchor = hubs.get(key);
      } else {
        const index = unknown.indexOf(friend);
        anchor = { x: 50 + (index % Math.max(1, Math.floor(width / 110))) * 110, y: height - 75 };
      }
      const cached = positions.get(friend.id);
      const sameLocation = cached?.key === (friend.location ? locationKey(friend.location) : "unplaced");
      return { id: friend.id, friend, anchor, lines: wrapName(friend.name), x: sameLocation ? cached.x : anchor.x + 10, y: sameLocation ? cached.y : anchor.y - 18, fx: sameLocation && cached.pinned ? cached.x : null, fy: sameLocation && cached.pinned ? cached.y : null };
    });
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const links = visibleConnections(friends, document.getElementById("showGroupLinks").checked)
      .map((link) => ({ ...link, source: byId.get(link.a), target: byId.get(link.b) }));
    const line = linkLayer.selectAll("line").data(links, (link) => link.id).join("line")
      .classed("group-link", (link) => link.group);
    line.selectAll("title").data((link) => [link]).join("title").text((link) => link.group ? `Group: ${link.group}` : `${link.source.friend.name} knows ${link.target.friend.name}`);
    const node = nodeLayer.selectAll("g.friend-node").data(nodes, (item) => item.id).join((enter) => {
      const group = enter.append("g").attr("class", "friend-node").attr("role", "button").attr("tabindex", 0);
      group.append("circle").attr("class", "node-hit").attr("r", 17);
      group.append("circle").attr("class", "node-dot").attr("r", 4.5);
      group.append("text").attr("text-anchor", "middle");
      group.append("title");
      return group;
    }).classed("is-due", (item) => daysToContact(item.friend) <= 0)
      .style("--location-name-color", (item) => locationNameColor(item.friend))
      .sort((a, b) => Number(daysToContact(a.friend) <= 0) - Number(daysToContact(b.friend) <= 0))
      .attr("aria-label", (item) => `${item.friend.name}${daysToContact(item.friend) <= 0 ? ", time to connect" : ""}`)
      .on("click", (event, item) => { if (!event.defaultPrevented) onSelect(item.id); })
      .on("keydown", (event, item) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(item.id); } });
    node.select("title").text((item) => `${item.friend.name} · ${item.friend.location?.label || "Location not set"}${daysToContact(item.friend) <= 0 ? " · Time to connect" : ""}`);
    node.select("text").each(function(item) {
      d3.select(this).selectAll("tspan").data(item.lines).join("tspan").attr("x", 0).attr("y", (_, i) => 20 + i * 13).text((line) => line);
    });
    node.call(d3.drag().on("start", (event, item) => {
      if (!event.active) simulation.alphaTarget(0.2).restart();
      item.fx = item.x; item.fy = item.y;
    }).on("drag", (event, item) => { item.fx = event.x; item.fy = event.y; })
      .on("end", (event, item) => {
        if (!event.active) simulation.alphaTarget(0);
        // Drag labels without changing saved locations or their map markers.
        positions.set(item.id, { x: item.x, y: item.y, pinned: true, key: item.friend.location ? locationKey(item.friend.location) : "unplaced" });
      }));
    function tick() {
      nodes.forEach((item) => {
        const margin = Math.max(35, Math.max(...item.lines.map((line) => line.length)) * 3.5);
        item.x = Math.max(margin, Math.min(width - margin, item.x));
        item.y = Math.max(25, Math.min(height - 40 - item.lines.length * 13, item.y));
        positions.set(item.id, { x: item.x, y: item.y, pinned: item.fx != null, key: item.friend.location ? locationKey(item.friend.location) : "unplaced" });
      });
      node.attr("transform", (item) => `translate(${item.x},${item.y})`);
      node.selectAll("circle").datum(function() { return this.parentNode.__data__; })
        .attr("cx", (item) => hasLocation(item.friend) ? item.anchor.x - item.x : 0)
        .attr("cy", (item) => hasLocation(item.friend) ? item.anchor.y - item.y : 0);
      // Connect the separated names so shared city coordinates never collapse an edge.
      const labelY = (item) => item.y + 16 + (item.lines.length - 1) * 6.5;
      line.attr("x1", (item) => item.source.x).attr("y1", (item) => labelY(item.source))
        .attr("x2", (item) => item.target.x).attr("y2", (item) => labelY(item.target));
    }
    simulation = d3.forceSimulation(nodes)
      .force("x", d3.forceX((item) => item.anchor.x).strength(0.16))
      .force("y", d3.forceY((item) => item.anchor.y - 16).strength(0.16))
      .force("collide", d3.forceCollide((item) => Math.max(
        22,
        Math.max(...item.lines.map((line) => line.length)) * 3.3 + 8,
        item.lines.length * 7 + 12
      )).strength(1).iterations(4))
      .on("tick", tick);
    simulation.tick(80); tick();
    unplacedLabel.attr("x", 25).attr("y", height - 115).style("display", unknown.length ? null : "none");
    document.getElementById("mapEmpty").hidden = friends.length > 0;
    document.getElementById("mapEmpty").textContent = "No friends in this view.";
    highlight(selectedId);
  }
  const resize = new ResizeObserver(() => {
    const measured = document.getElementById("mapSection").clientWidth;
    if (!measured) return;
    const newWidth = Math.max(300, measured);
    if (Math.abs(newWidth - width) < 1) return;
    width = newWidth;
    height = width < 600 ? 540 : 610;
    svg.attr("viewBox", `0 0 ${width} ${height}`);
    projection.fitExtent([[20, 30], [width - 20, height - 130]], { type: "Sphere" });
    geography.selectAll("path").data(countries.features).join("path").attr("d", path);
    geography.selectAll("path").selectAll("title").data((country) => [country]).join("title").text((country) => country.properties.name);
    positions.clear();
    svg.call(zoom.transform, d3.zoomIdentity);
    update(current);
  });
  projection.fitExtent([[20, 30], [width - 20, height - 130]], { type: "Sphere" });
  geography.selectAll("path").data(countries.features).join("path").attr("d", path);
  geography.selectAll("path").selectAll("title").data((country) => [country]).join("title").text((country) => country.properties.name);
  resize.observe(document.getElementById("mapSection"));
  return { update, highlight };
}
