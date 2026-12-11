/* Cell movement and mitosis dashboard (D3 v7).
 *
 * Color rule: the four cell-line colors mean cell line and nothing else, everywhere. Tracks and division
 * ticks carry the color their sequence has in Graph 1. Everything else is neutral gray; selection is black.
 *
 * Linking (by ids, never by matching x positions). Lineage ids repeat across sequences, so a lineage is
 * always identified by sequence + lineage id; track ids are unique across the whole dataset.
 *   click bar (G1)                -> show only that sequence in G2 and G3
 *   click checkbox (G1)           -> add or remove that sequence
 *   "Show all 25"                 -> back to every sequence (the default)
 *   hover bar (G1)                -> bring that sequence forward in G2 and G3
 *   click division tick (G3)      -> select its parent track (G2) and its lineage row (G3)
 *   click near a track line (G2)  -> select that track and its lineage; its division tick if it divided
 *   drag across the timeline (G3) -> time window: ticks outside it fade, counts shown above
 *   double-click G2 or G3         -> clear track/division selection and time window
 */
(() => {
  "use strict";

  const LINE_COLORS = { "HEK293T": "#c8691f", "MCF10A": "#1b7fb0", "MDA-MB-231": "#5c8a24", "U87": "#8a5cc0" };
  const C = { ink: "#0b0b0b", ink2: "#52514e", faint: "#9a9890", band: "#dcdad2", grid: "#e1e0d9",
              rowSel: "#ebe9e2", zebra: "#f3f2ee", surface: "#fcfcfb" };
  const END_LABEL = { division: "Divided", end_of_recording: "Recording ended", left_or_lost: "Left view / lost" };
  const END_SYMBOL = { division: d3.symbolDiamond, end_of_recording: d3.symbolSquare, left_or_lost: d3.symbolCircle };
  const ROW_MIN = 8, ROW_MAX = 22;      // lineage rows are labelled when they are at least ROW_MIN px tall
  const GROUP_MIN = 11, GROUP_GAP = 3;  // px per sequence block in Graph 3 when several are shown

  // shown: sids picked in Graph 1; data: their loaded files, in Graph 1 order; sel: { t, l, sid }
  // dist: "corr" (default) = whole-field camera shifts removed; "raw" = distances summed as recorded
  const state = { meta: null, seqs: [], shown: new Set(), data: [], sel: null, brush: null, dist: "corr",
                  hover: null, cache: new Map(), g2: null, g3: null };
  const tip = d3.select("#tip");
  const fmt = { r2: d3.format(".2f"), int: d3.format(",d"), h: d3.format(".2~f") };
  const colorOf = (sid) => LINE_COLORS[state.seqs[sid].line];
  const isMulti = () => state.data.length > 1;
  const plural = (n, word) => `${fmt.int(n)} ${word}${n === 1 ? "" : "s"}`;

  // ---------------------------------------------------------------- tooltip
  function showTip(event, rows) {
    tip.html("<table>" + rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("") + "</table>")
      .style("display", "block");
    const w = tip.node().offsetWidth, h = tip.node().offsetHeight;
    let x = event.clientX + 14, y = event.clientY + 14;
    if (x + w > window.innerWidth - 8) x = event.clientX - w - 14;
    if (y + h > window.innerHeight - 8) y = event.clientY - h - 14;
    tip.style("left", x + "px").style("top", y + "px");
  }
  const hideTip = () => tip.style("display", "none");

  function size(sel) {
    const r = sel.node().getBoundingClientRect();
    return { w: Math.max(200, r.width), h: Math.max(120, r.height) };
  }

  // ---------------------------------------------------------------- data and selection
  function loadSeq(sid) {
    if (!state.cache.has(sid)) {
      state.cache.set(sid, d3.json(`data/seq/${sid}.json`).then(d => {
        for (const t of d.tracks) t.sid = sid;
        for (const v of d.divisions) v.sid = sid;
        for (const r of d.lineages.rows) r.sid = sid;
        d.trackById = new Map(d.tracks.map(t => [t.t, t]));
        d.divByTrack = new Map(d.divisions.map(v => [v.t, v]));
        return d;
      }));
    }
    return state.cache.get(sid);
  }

  async function showSeqs(sids) {
    const shown = new Set(sids);
    state.shown = shown;
    renderG1();
    const data = await Promise.all([...shown].sort(d3.ascending).map(loadSeq));
    if (state.shown !== shown) return;        // a newer click won
    state.data = data;
    state.brush = null;
    state.hover = null;
    if (state.sel && !shown.has(state.sel.sid)) state.sel = null;
    renderG1();
    renderText();
    renderG2();
    renderG3();
  }

  function toggleSeq(sid) {
    const next = new Set(state.shown);
    if (!next.delete(sid)) next.add(sid);
    if (next.size) showSeqs(next);            // at least one sequence always stays on
  }

  const selData = () => state.sel && state.data.find(d => d.sid === state.sel.sid);

  // selection changes restyle the views in place (no rebuild), so double-clicks reach their target
  function refreshSelection() {
    renderG1();
    if (state.g2) state.g2.update();
    if (state.g3) state.g3.update();
  }

  function clearSelection() {
    state.sel = null;
    state.brush = null;
    if (state.g3) state.g3.clearBrush();
    refreshSelection();
  }

  function selectTrack(d) {                   // d: a track or a division (both carry t, l and sid)
    state.sel = { t: d.t, l: d.l, sid: d.sid };
    refreshSelection();
  }

  function hoverSeq(sid) {
    if (!(isMulti() && state.data.some(d => d.sid === sid))) sid = null;
    if (state.hover === sid) return;
    state.hover = sid;
    if (state.g2) state.g2.focus();
    if (state.g3) state.g3.update();
  }

  // ---------------------------------------------------------------- legend, captions, header
  function renderLegend() {
    d3.select("#legend").selectAll("span").data(state.meta.cell_lines).join("span")
      .html(c => `<i style="background:${LINE_COLORS[c]}"></i>${c}`);
  }

  function renderText() {
    const S = state.data.map(d => state.seqs[d.sid]);
    const sum = (k) => d3.sum(S, s => s[k]);
    const multi = isMulti();
    const title = !multi ? S[0].seq : S.length === state.seqs.length ? `All ${S.length} sequences` : `${S.length} sequences`;
    d3.select("#seqinfo").html(`<span>${title}</span><small>${plural(sum("n_tracks"), "track")} · ` +
      `${plural(sum("n_div"), "division")} in ${fmt.int(sum("n_div_lin"))} of ${fmt.int(sum("n_lin"))} lineages · ` +
      `${fmt.r2(multi ? 100 * sum("n_div") / sum("cell_h") : S[0].rate)} per 100 cell-hours</small>`);

    d3.select("#g2cap").text((multi
      ? "Each line = one track, in its sequence's color from Graph 1; dashed = median of each sequence " +
        "(hover a bar to bring one forward). Selected track ends in "
      : "Gray lines = every track in the sequence; gray band = middle 50% of tracks still observed; " +
        "dashed = median. Colored = selected track (") + "◆ divided, ■ recording ended, ○ left view / lost" + (multi ? "." : ")."));
    renderG2Note(S);
  }

  function renderG2Note(S = state.data.map(d => state.seqs[d.sid])) {
    const n = d3.sum(S, s => s.n_shift);
    const shifts = `${n} whole-field camera shift${n === 1 ? "" : "s"} in ` +
      (S.length > 1 ? `${S.filter(s => s.n_shift).length} of the ${S.length} sequences` : "this sequence");
    d3.select("#g2note").text(state.dist === "corr"
      ? (n ? `Corrected: ${shifts} removed from the distances.` : "Corrected: no whole-field camera shifts were detected.")
      : (n ? `Raw: ${shifts} counted as cell movement.` : "Raw: distances as recorded (no camera shifts detected)."));
  }

  // ---------------------------------------------------------------- Graph 1
  function renderG1() {
    const svg = d3.select("#g1svg");
    const { w, h } = size(svg);
    const m = { t: 4, r: 40, b: 34, l: 136 };
    const iw = w - m.l - m.r, ih = h - m.t - m.b;
    svg.attr("viewBox", `0 0 ${w} ${h}`);
    const y = d3.scaleBand().domain(state.seqs.map(d => d.sid)).range([0, ih]).paddingInner(0.22);
    const x = d3.scaleLinear().domain([0, d3.max(state.seqs, d => d.rate)]).nice().range([0, iw]);
    const on = (d) => state.shown.has(d.sid);
    // black outline: the only sequence shown, or the one the selected track belongs to
    const strong = (d) => on(d) && (state.shown.size === 1 || (state.sel !== null && state.sel.sid === d.sid));

    d3.select("#showall").property("disabled", state.shown.size === state.seqs.length);

    const g = svg.selectAll("g.root").data([0]).join("g").attr("class", "root").attr("transform", `translate(${m.l},${m.t})`);
    g.selectAll("g.gridline").data([0]).join("g").attr("class", "gridline")
      .attr("transform", `translate(0,${ih})`).call(d3.axisBottom(x).ticks(5).tickSize(-ih).tickFormat(""));
    g.selectAll("g.axis").data([0]).join("g").attr("class", "axis")
      .attr("transform", `translate(0,${ih})`).call(d3.axisBottom(x).ticks(5));
    g.selectAll("text.axis-title").data([0]).join("text").attr("class", "axis-title")
      .attr("x", iw / 2).attr("y", ih + 30).attr("text-anchor", "middle").text("Divisions per 100 cell-hours");

    const bh = Math.min(y.bandwidth(), 22), box = Math.min(11, bh);
    const rows = g.selectAll("g.bar").data(state.seqs, d => d.sid).join(enter => {
      const r = enter.append("g").attr("class", "bar");
      r.append("rect").attr("class", "hit").attr("fill", "transparent");
      r.append("rect").attr("class", "fill").attr("rx", 3);
      r.append("text").attr("class", "barlabel").attr("text-anchor", "end").attr("dy", "0.35em");
      r.append("text").attr("class", "barvalue").attr("dy", "0.35em");
      const c = r.append("g").attr("class", "check").attr("role", "checkbox").attr("tabindex", 0)
        .attr("aria-label", d => `Show ${d.seq}`);
      c.append("rect").attr("class", "checkhit").attr("fill", "transparent");
      c.append("rect").attr("class", "box").attr("rx", 2);
      c.append("path").attr("fill", "none").attr("stroke", C.surface).attr("stroke-width", 1.6);
      return r;
    });
    rows.attr("transform", d => `translate(0,${y(d.sid) + y.bandwidth() / 2})`)
      .attr("data-seq", d => d.seq)
      .on("click", (e, d) => showSeqs([d.sid]))
      .on("mouseenter", (e, d) => hoverSeq(d.sid))
      .on("mousemove", (e, d) => showTip(e, [
        ["Sequence", d.seq], ["Cell line", d.line], ["Divisions / 100 cell-h", fmt.r2(d.rate)],
        ["Recorded divisions", d.n_div], ["Cell-hours observed", fmt.int(Math.round(d.cell_h))],
        ["Recording length", d.rec_h + " h"], ["Annotated span", d.ann_h + " h"],
        ["Cells per frame", `${d.cmin}–${d.cmax}`]]))
      .on("mouseleave", () => { hoverSeq(null); hideTip(); });
    rows.select("rect.hit").attr("x", -m.l).attr("y", -y.step() / 2).attr("width", w).attr("height", y.step());
    rows.select("rect.fill").attr("y", -bh / 2).attr("height", bh).attr("width", d => x(d.rate))
      .attr("fill", d => on(d) ? LINE_COLORS[d.line] : C.surface)
      .attr("stroke", d => strong(d) ? C.ink : LINE_COLORS[d.line])
      .attr("stroke-width", d => strong(d) ? 2 : 1);
    rows.select("text.barlabel").attr("x", -6).text(d => d.seq)
      .attr("font-weight", d => strong(d) ? 700 : 400)
      .style("fill", d => strong(d) ? C.ink : null);
    rows.select("text.barvalue").attr("x", d => x(d.rate) + 4).text(d => fmt.r2(d.rate));

    const checks = rows.select("g.check").attr("transform", `translate(${-m.l + 9},0)`)
      .attr("aria-checked", d => on(d))
      .on("click", (e, d) => { e.stopPropagation(); toggleSeq(d.sid); })
      .on("keydown", (e, d) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggleSeq(d.sid); } });
    checks.select("rect.checkhit").attr("x", -9).attr("y", -y.step() / 2).attr("width", 20).attr("height", y.step());
    checks.select("rect.box").attr("x", -box / 2).attr("y", -box / 2).attr("width", box).attr("height", box)
      .attr("fill", d => on(d) ? C.ink2 : C.surface).attr("stroke", C.ink2);
    checks.select("path").attr("d", `M${-box * 0.28},0 L${-box * 0.05},${box * 0.24} L${box * 0.3},${-box * 0.24}`)
      .attr("display", d => on(d) ? null : "none");
  }

  // ---------------------------------------------------------------- Graph 2
  // Track lines are drawn on canvas (up to 5,903 of them); axes, medians and highlights are SVG on top.
  function renderG2() {
    if (!state.data.length) return;
    const multi = isMulti();
    const fh = state.meta.frame_h;
    const corr = state.dist === "corr";
    const di = corr ? 2 : 1;                                     // index of the distance in each track point
    const bandOf = (d) => (corr ? d.band_c : d.band);
    const total = (t) => (corr ? t.distc : t.dist);
    // mix the drawing order so that no sequence sits on top of all the others
    const tracks = state.data.flatMap(d => d.tracks);
    if (multi) tracks.sort((a, b) => (a.t * 7919) % 5903 - (b.t * 7919) % 5903);

    const svg = d3.select("#g2svg");
    const { w, h } = size(svg);
    const m = { t: 8, r: 14, b: 34, l: 52 };
    const iw = w - m.l - m.r, ih = h - m.t - m.b;
    svg.attr("viewBox", `0 0 ${w} ${h}`);
    svg.selectAll("*").remove();

    const x = d3.scaleLinear().domain([0, d3.max(tracks, t => t.dur) || 1]).nice().range([0, iw]);
    const y = d3.scaleLinear().domain([0, d3.max(tracks, total) || 1]).nice().range([ih, 0]);
    const px = (p) => x(p[0] * fh), py = (p) => y(p[di]);

    // ---- canvas layers: base = every line, focus = the sequence hovered in Graph 1
    function layer(id) {
      const cv = d3.select(id).node(), r = window.devicePixelRatio || 1;
      cv.width = Math.round(w * r);
      cv.height = Math.round(h * r);
      const ctx = cv.getContext("2d");
      ctx.setTransform(r, 0, 0, r, m.l * r, m.t * r);
      return ctx;
    }
    function strokeTracks(ctx, ts, alpha) {
      const line = d3.line().x(px).y(py).context(ctx);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 0.7;
      for (const t of ts) {
        ctx.strokeStyle = multi ? colorOf(t.sid) : C.faint;
        ctx.beginPath();
        line(t.p);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    const base = layer("#g2base"), focusCtx = layer("#g2focus");
    base.strokeStyle = C.grid;
    base.lineWidth = 1;
    base.beginPath();
    for (const v of x.ticks(6)) { base.moveTo(x(v), 0); base.lineTo(x(v), ih); }
    for (const v of y.ticks(5)) { base.moveTo(0, y(v)); base.lineTo(iw, y(v)); }
    base.stroke();
    if (!multi) {
      base.fillStyle = C.band;
      base.globalAlpha = 0.85;
      base.beginPath();
      d3.area().x(b => x(b[0])).y0(b => y(b[1])).y1(b => y(b[3])).context(base)(bandOf(state.data[0]));
      base.fill();
    }
    const alpha = multi ? Math.max(0.3, Math.min(0.5, 0.55 - tracks.length / 20000)) : 0.22;
    strokeTracks(base, tracks, alpha);

    // ---- axes and medians
    const g = svg.append("g").attr("transform", `translate(${m.l},${m.t})`);
    g.append("g").attr("class", "axis").attr("transform", `translate(0,${ih})`).call(d3.axisBottom(x).ticks(6));
    g.append("g").attr("class", "axis").call(d3.axisLeft(y).ticks(5, ",d"));
    g.append("text").attr("class", "axis-title").attr("x", iw / 2).attr("y", ih + 30).attr("text-anchor", "middle")
      .text("Hours since track start");
    g.append("text").attr("class", "axis-title").attr("transform", "rotate(-90)").attr("x", -ih / 2).attr("y", -40)
      .attr("text-anchor", "middle").text("Cumulative distance (px)");

    const medLine = d3.line().x(b => x(b[0])).y(b => y(b[2]));
    const medians = g.append("g").selectAll("g").data(state.data).join("g").attr("class", "median");
    if (multi) medians.append("path").attr("d", d => medLine(bandOf(d))).attr("fill", "none")
      .attr("stroke", C.surface).attr("stroke-width", 3.4).attr("opacity", 0.8);
    medians.append("path").attr("d", d => medLine(bandOf(d))).attr("fill", "none")
      .attr("stroke", d => multi ? colorOf(d.sid) : C.ink2).attr("stroke-width", 1.8).attr("stroke-dasharray", "5 3");

    // ---- hover + selected tracks
    const hoverG = g.append("g");
    const selG = g.append("g");
    state.g2 = { update, focus };
    update();

    function dim() {       // push the mass of lines back while one sequence or one track is in focus
      const o = !multi ? 1 : state.hover !== null ? 0.15 : state.sel ? 0.4 : 1;
      d3.select("#g2base").style("opacity", o);
      medians.attr("opacity", d => state.hover !== null ? (d.sid === state.hover ? 1 : 0.1) : o);
    }
    function focus() {
      focusCtx.clearRect(-m.l, -m.t, w, h);
      if (state.hover !== null) strokeTracks(focusCtx, state.data.find(d => d.sid === state.hover).tracks, 0.5);
      dim();
    }
    function update() {
      const d = selData();
      drawTrack(selG, d ? d.trackById.get(state.sel.t) : null, true);
      focus();
    }

    function drawTrack(sel, t, selected) {
      sel.selectAll("*").remove();
      if (!t) return;
      const path = d3.line().x(px).y(py)(t.p);
      if (multi) sel.append("path").attr("d", path).attr("fill", "none").attr("stroke", C.surface).attr("stroke-width", 5);
      sel.append("path").attr("d", path).attr("fill", "none")
        .attr("stroke", selected ? colorOf(t.sid) : C.ink2)
        .attr("stroke-width", selected ? 2.6 : 1.4)
        .attr("data-track", t.t).attr("class", selected ? "seltrack" : "hovertrack");
      if (!selected) return;
      const last = t.p[t.p.length - 1], lx = px(last), ly = py(last);
      const filled = t.end !== "left_or_lost";
      sel.append("path").attr("class", "endmark").attr("transform", `translate(${lx},${ly})`)
        .attr("d", d3.symbol(END_SYMBOL[t.end], 90)())
        .attr("fill", filled ? C.ink : C.surface).attr("stroke", filled ? C.surface : C.ink).attr("stroke-width", 1.5);
      const anchorEnd = lx > iw * (multi ? 0.5 : 0.7);
      sel.append("text").attr("x", lx + (anchorEnd ? -9 : 9)).attr("y", ly + 4)
        .attr("text-anchor", anchorEnd ? "end" : "start").attr("font-size", 11.5).attr("fill", C.ink)
        .attr("paint-order", "stroke").attr("stroke", C.surface).attr("stroke-width", 3)
        .text(`${multi ? state.seqs[t.sid].seq + " · " : ""}lineage ${t.l} · ${END_LABEL[t.end].toLowerCase()}`);
    }

    // ---- nearest-point picking over every track point (built on first use: up to 229,890 points)
    let P = null, delaunay = null;
    const nearest = (event) => {
      if (!P) {
        P = [];
        for (const t of tracks) for (const p of t.p) P.push([px(p), py(p), t, p]);
        delaunay = d3.Delaunay.from(P, q => q[0], q => q[1]);
      }
      const [mx, my] = d3.pointer(event, g.node());
      const q = P[delaunay.find(mx, my)];
      return q && Math.hypot(q[0] - mx, q[1] - my) <= 24 ? q : null;
    };
    const ring = g.append("circle").attr("r", 4).attr("fill", "none").attr("stroke", C.ink).attr("display", "none");
    const leave = () => { ring.attr("display", "none"); drawTrack(hoverG, null); hideTip(); };
    g.append("rect").attr("class", "overlay").attr("width", iw).attr("height", ih).attr("fill", "transparent")
      .style("cursor", "pointer")
      .on("mousemove", (event) => {
        const q = nearest(event);
        if (!q) { leave(); return; }
        const [cx, cy, t, p] = q;
        ring.attr("display", null).attr("cx", cx).attr("cy", cy);
        drawTrack(hoverG, state.sel && state.sel.t === t.t ? null : t, false);
        showTip(event, [["Sequence", state.seqs[t.sid].seq], ["Lineage", t.l], ["Frame", t.s + p[0]],
          ["Hours since video start", fmt.h((t.s + p[0]) * fh)],
          ["Hours since track start", fmt.h(p[0] * fh)], ["Distance so far", fmt.int(p[di]) + " px" +
            (p[1] !== p[2] ? ` (${corr ? "raw" : "corrected"}: ${fmt.int(p[corr ? 1 : 2])})` : "")],
          ["Track", `${fmt.h(t.dur)} h, ${fmt.int(total(t))} px, ${END_LABEL[t.end].toLowerCase()}`]]
          .concat(t.shifts ? [["Camera shifts in track", `${t.shifts} (${corr ? "removed" : "counted as movement"})`]] : [])
          .concat(t.gaps ? [["Frame gaps", t.gaps]] : []));
      })
      .on("mouseleave", leave)
      .on("click", (event) => { const q = nearest(event); if (q) selectTrack(q[2]); });
    svg.on("dblclick", (e) => { e.preventDefault(); clearSelection(); });
  }

  // ---------------------------------------------------------------- Graph 3
  // Every lineage with a division gets its own row. With several sequences the rows are stacked in one block
  // per sequence and shrink to fit, so everything stays on one screen; lineage labels return once rows are
  // tall enough. g3.update() restyles the view for the current selection, hover and time window.
  function layoutG3(avail) {
    const counts = state.data.map(d => d.lineages.rows.length);
    if (counts.length === 1) {
      const rowH = Math.max(ROW_MIN, Math.min(ROW_MAX, avail / (counts[0] + 1)));
      return { heights: [rowH * counts[0]], gap: 0, noneH: rowH };
    }
    const noneH = 16, room = avail - noneH - GROUP_GAP * counts.length;
    const heightsAt = (rowH) => counts.map(n => Math.max(GROUP_MIN, n * rowH));
    let lo = 0, hi = ROW_MAX;                                     // tallest row height that still fits
    if (d3.sum(heightsAt(hi)) <= room) lo = hi;
    else for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (d3.sum(heightsAt(mid)) <= room) lo = mid; else hi = mid;
    }
    return { heights: heightsAt(lo), gap: GROUP_GAP, noneH };
  }

  function renderG3() {
    if (!state.data.length) return;
    const multi = isMulti();
    const svg = d3.select("#g3svg");
    const m = { t: 4, r: 34, b: 36 };
    const caption = d3.select("#g3cap");
    const tickText = "Each tick = one recorded division. Every lineage with a division has its own row, sorted by first division";
    // set the longest caption first: its height decides how much room the chart has
    caption.text(`${tickText}; dark tick + number = several divisions in one lineage in the same frame; ` +
      "numbers at right = divisions per row.");
    const { w, h } = size(svg);
    const { heights, gap, noneH } = layoutG3(h - m.t - m.b);

    let top = 0;
    const groups = state.data.map((d, i) => {
      const rows = d.lineages.rows, rowH = heights[i] / rows.length;
      const grp = { d, s: state.seqs[d.sid], rows, rowH, y0: top, h: heights[i], index: new Map(rows.map((r, j) => [r.l, j])) };
      top += heights[i] + gap;
      return grp;
    });
    const groupOf = new Map(groups.map(q => [q.d.sid, q]));
    const rowY = (r) => { const q = groupOf.get(r.sid); return q.y0 + q.index.get(r.l) * q.rowH; };
    const rowHOf = (r) => groupOf.get(r.sid).rowH;
    const midY = (r) => rowY(r) + rowHOf(r) / 2;
    const labelled = d3.min(groups, q => q.rowH) >= ROW_MIN - 1e-6;
    const noneY = top, ih = top + noneH;
    m.l = multi ? (labelled ? 160 : 112) : 62;
    const iw = w - m.l - m.r;
    if (!labelled) caption.text(`${tickText}, stacked by sequence; dark tick = several divisions in one lineage in the ` +
      "same frame; numbers at right = divisions per sequence. Show fewer sequences to see lineage labels.");

    svg.attr("viewBox", `0 0 ${w} ${h}`);
    svg.selectAll("*").remove();
    const maxH = d3.max(groups, q => q.s.rec_h);
    const x = d3.scaleLinear().domain([0, maxH]).range([0, iw]);
    const nTicks = Math.min(20, maxH / 4);
    const allRows = groups.flatMap(q => q.rows);
    const divs = groups.flatMap(q => q.d.divisions);
    const g = svg.append("g").attr("transform", `translate(${m.l},${m.t})`);

    // zebra: alternate lineage rows when labelled, alternate sequences otherwise
    const stripes = labelled
      ? groups.flatMap(q => q.rows.filter((r, i) => i % 2 === 1).map(r => ({ y: rowY(r), h: q.rowH })))
      : groups.filter((q, i) => i % 2 === 1).map(q => ({ y: q.y0, h: q.h }));
    g.append("g").selectAll("rect").data(stripes).join("rect")
      .attr("y", r => r.y).attr("width", iw).attr("height", r => r.h).attr("fill", C.zebra);
    const selBg = g.append("g");                                  // selected lineage row background
    g.append("g").attr("class", "gridline").attr("transform", `translate(0,${ih})`)
      .call(d3.axisBottom(x).ticks(nTicks).tickSize(-ih).tickFormat(""));
    g.append("g").attr("class", "axis").attr("transform", `translate(0,${ih})`).call(d3.axisBottom(x).ticks(nTicks));
    g.append("text").attr("class", "axis-title").attr("x", iw / 2).attr("y", ih + 31).attr("text-anchor", "middle")
      .text("Hours since video start");

    // shade time with no data: before a late annotation start, and after a shorter recording ends
    const blanks = groups.flatMap(q => {
      const start = q.s.first_f * state.meta.frame_h;
      return [{ q, a: 0, b: start, text: "not annotated" }, { q, a: q.s.rec_h, b: maxH, text: "recording ended" }];
    }).filter(b => b.b > b.a);
    const blankG = g.append("g").attr("class", "blank");
    blankG.selectAll("rect").data(blanks).join("rect").attr("x", b => x(b.a)).attr("width", b => x(b.b) - x(b.a))
      .attr("y", b => b.q.y0).attr("height", b => b.q.h).attr("fill", C.band).attr("opacity", 0.5);
    blankG.selectAll("text").data(blanks.filter(b => x(b.b) - x(b.a) > 80)).join("text")
      .attr("x", b => x((b.a + b.b) / 2)).attr("y", b => multi ? b.q.y0 + b.q.h / 2 : 8).attr("dy", "0.35em")
      .attr("text-anchor", "middle").attr("font-size", multi ? 9.5 : 10.5).attr("fill", C.ink2).text(b => b.text);

    // labels: lineages when they fit, plus the sequence of each block
    const fsOf = (r) => Math.max(7.5, Math.min(11, rowHOf(r) - 1.5));
    const labels = g.append("g").selectAll("text").data(labelled ? allRows : []).join("text").attr("class", "rowlabel")
      .attr("x", -6).attr("y", midY).attr("dy", "0.35em").attr("text-anchor", "end")
      .attr("font-size", fsOf).text(r => "L" + r.l);
    const seqLabels = g.append("g").selectAll("text").data(multi ? groups : []).join("text").attr("class", "seqlabel")
      .attr("x", labelled ? 6 - m.l : -6).attr("y", q => q.y0 + (labelled ? Math.min(q.h, q.rowH) : q.h) / 2)
      .attr("dy", "0.35em").attr("text-anchor", labelled ? "start" : "end").attr("font-size", 10).text(q => q.s.seq);
    const totals = labelled ? allRows.map(r => ({ y: midY(r), n: r.n, fs: fsOf(r) - 0.5 }))
      : groups.map(q => ({ y: q.y0 + q.h / 2, n: q.s.n_div, fs: 9.5 }));
    g.append("g").selectAll("text").data(totals).join("text").attr("class", "rowcount")
      .attr("x", iw + 6).attr("y", r => r.y).attr("dy", "0.35em").attr("font-size", r => r.fs).text(r => r.n);
    if (multi) g.append("g").selectAll("line").data(groups.slice(1)).join("line").attr("x1", -m.l).attr("x2", iw + m.r)
      .attr("y1", q => q.y0 - gap / 2).attr("y2", q => q.y0 - gap / 2).attr("stroke", C.band);
    g.append("line").attr("x1", -m.l).attr("x2", iw + m.r).attr("y1", noneY).attr("y2", noneY).attr("stroke", C.band);
    g.append("text").attr("class", "summary-row").attr("x", 4).attr("y", noneY + noneH / 2).attr("dy", "0.35em")
      .attr("font-size", Math.max(10, Math.min(11, noneH - 1.5)))
      .text(`${fmt.int(d3.sum(groups, q => q.d.lineages.n_none))} of ${fmt.int(d3.sum(groups, q => q.d.lineages.n_all))} ` +
        "lineages had no recorded division (grouped here, no ticks)");

    // time-window brush (below the ticks so ticks stay clickable)
    const brush = d3.brushX().extent([[0, 0], [iw, noneY]])
      .on("end", (event) => {
        if (!event.sourceEvent) return;                         // programmatic move/clear
        state.brush = event.selection ? event.selection.map(x.invert) : null;
        update();
      });
    const bg = g.append("g").attr("class", "brush").call(brush);
    bg.select(".selection").attr("fill", C.band).attr("fill-opacity", 0.6).attr("stroke", C.ink2);
    if (state.brush) bg.call(brush.move, state.brush.map(x));

    // ticks, in the sequence's cell-line color
    const tickH = (v) => Math.max(rowHOf(v) >= ROW_MIN - 1e-6 ? 6 : 2.5, rowHOf(v) * 0.74);
    const ticks = g.append("g").attr("class", "ticks").selectAll("rect").data(divs).join("rect")
      .attr("x", v => x(v.h) - 1.2).attr("width", 2.4)
      .attr("y", v => midY(v) - tickH(v) / 2).attr("height", tickH)
      .attr("fill", v => colorOf(v.sid)).attr("data-track", v => v.t);
    // several divisions, same lineage, same frame
    const many = d3.groups(divs.filter(v => v.mult > 1), v => `${v.sid}|${v.l}|${v.f}`).map(([, vs]) => vs[0]);
    const mg = g.append("g").attr("class", "multi");
    const mRects = mg.selectAll("rect").data(many).join("rect").attr("x", v => x(v.h) - 2).attr("width", 4)
      .attr("y", v => midY(v) - tickH(v) / 2).attr("height", tickH).attr("fill", C.ink2);
    const mTexts = mg.selectAll("text").data(labelled ? many : []).join("text").attr("x", v => x(v.h) + 4).attr("y", midY)
      .attr("dy", "0.35em").attr("font-size", v => fsOf(v) - 1).attr("fill", C.ink).text(v => v.mult);
    const selTop = g.append("g");                                 // selected division diamond

    // Wide invisible hit targets. They overlap when rows are thin, so the division nearest the pointer wins.
    const at = (event) => {
      const [mx, my] = d3.pointer(event, g.node());
      return d3.least(divs, v => Math.hypot(x(v.h) - mx, midY(v) - my));
    };
    const hitH = (v) => Math.max(5, rowHOf(v));
    g.append("g").selectAll("rect").data(divs).join("rect").attr("class", "tickhit")
      .attr("x", v => x(v.h) - 5).attr("width", 10).attr("y", v => midY(v) - hitH(v) / 2).attr("height", hitH)
      .attr("fill", "transparent").attr("data-track", v => v.t)
      .on("mousemove", (e) => {
        const v = at(e);
        showTip(e, [["Sequence", state.seqs[v.sid].seq], ["Lineage", v.l], ["Dividing cell", v.cell], ["Frame", v.f],
          ["Hours since video start", fmt.h(v.h)], ["Daughter cells", v.kids],
          ["Divisions in this lineage, this frame", v.mult]]);
      })
      .on("mouseleave", hideTip)
      .on("click", (e) => { e.stopPropagation(); selectTrack(at(e)); });

    function update() {
      const sel = state.sel;
      const isSel = (r) => sel !== null && r.sid === sel.sid && r.l === sel.l;
      const inWin = (v) => !state.brush || (v.h >= state.brush[0] && v.h <= state.brush[1]);
      const op = (v) => {
        if (state.hover !== null) return v.sid === state.hover ? 1 : 0.15;
        return !inWin(v) ? 0.22 : sel !== null && !isSel(v) ? 0.3 : 1;
      };
      selBg.selectAll("rect").data(allRows.filter(isSel)).join("rect").attr("class", "linband")
        .attr("x", -m.l).attr("width", iw + m.l + m.r)
        .attr("y", r => midY(r) - Math.max(4, rowHOf(r)) / 2).attr("height", r => Math.max(4, rowHOf(r)))
        .attr("fill", C.rowSel);
      labels.attr("class", r => "rowlabel" + (isSel(r) ? " sel" : ""));
      seqLabels.attr("class", q => "seqlabel" +
        (q.d.sid === state.hover || (sel !== null && q.d.sid === sel.sid) ? " sel" : ""));
      ticks.attr("opacity", op);
      mRects.attr("opacity", op);
      mTexts.attr("opacity", op);
      const d = selData(), v = d && d.divByTrack.get(sel.t);
      selTop.selectAll("path").data(v ? [v] : []).join("path").attr("class", "seldiv")
        .attr("transform", q => `translate(${x(q.h)},${midY(q)})`)
        .attr("d", q => d3.symbol(d3.symbolDiamond, Math.max(70, rowHOf(q) ** 2 * 0.9))())
        .attr("fill", C.ink).attr("stroke", C.surface).attr("stroke-width", 1.5);
      const info = d3.select("#brushinfo");
      if (state.brush) {
        const inside = divs.filter(inWin);
        info.text(`Time window ${state.brush[0].toFixed(1)}–${state.brush[1].toFixed(1)} h: ` +
          `${fmt.int(inside.length)} of ${fmt.int(divs.length)} divisions, in ` +
          plural(new Set(inside.map(q => `${q.sid}|${q.l}`)).size, "lineage") +
          (multi ? `, ${plural(new Set(inside.map(q => q.sid)).size, "sequence")}` : ""));
      } else info.text("");
    }
    update();

    state.g3 = { update, clearBrush: () => bg.call(brush.move, null) };
    svg.on("dblclick", (e) => { e.preventDefault(); clearSelection(); });
  }

  // ---------------------------------------------------------------- video
  function toggleVideo() {
    const video = d3.select("#video"), frame = video.select("iframe").node();
    const open = video.property("hidden");
    video.property("hidden", !open);
    d3.select("main").classed("show-video", open);
    d3.select("#videotoggle").text(open ? "Back to dashboard" : "Watch video");
    hideTip();
    if (open && !frame.src) frame.src = frame.dataset.src;        // YouTube loads only when first opened
    if (!open) frame.contentWindow.postMessage('{"event":"command","func":"pauseVideo","args":""}', "https://www.youtube.com");
  }

  // ---------------------------------------------------------------- boot
  async function init() {
    state.meta = await d3.json("data/sequences.json");
    state.seqs = state.meta.sequences;                            // sid = position in this list
    renderLegend();
    const showAll = () => showSeqs(state.seqs.map(s => s.sid));
    d3.select("#showall").on("click", showAll);
    d3.select("#videotoggle").on("click", toggleVideo);
    d3.selectAll('input[name="dist"]').on("change", (e) => {
      state.dist = e.target.value;
      hideTip();
      renderG2Note();
      renderG2();
    });
    let timer = null;
    window.addEventListener("resize", () => {
      clearTimeout(timer);
      timer = setTimeout(() => { renderG1(); renderG2(); renderG3(); }, 120);
    });
    await showAll();
  }
  init();
})();
