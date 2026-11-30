// Track real vehicle observations. Never extrapolate past the last GPS report.
export function createLiveBusTracker({ makeMarker, removeMarker, visible, now = () => performance.now(), requestFrame = cb => requestAnimationFrame(cb), cancelFrame = id => cancelAnimationFrame(id) }) {
  const tracks = new Map();
  let frame = null, disposed = false;
  const position = v => [Number(v.lat), Number(v.lon)];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  function at(track, time) {
    if (!track.motion) return track.target;
    const { from, start, duration } = track.motion;
    const t = Math.max(0, Math.min(1, (time - start) / duration));
    return from.map((p, i) => p + (track.target[i] - p) * t);
  }
  function stop(track) {
    if (track.marker) removeMarker(track.marker);
    track.marker = null;
    track.motion = null;
  }
  function tick() {
    frame = null;
    if (disposed) return;
    const time = now();
    let moving = false;
    for (const track of tracks.values()) {
      if (!track.marker || !track.motion) continue;
      track.marker.setLatLng(at(track, time));
      if (time >= track.motion.start + track.motion.duration) track.motion = null;
      else moving = true;
    }
    if (moving) frame = requestFrame(tick);
  }
  function sync(vehicles) {
    if (disposed) return;
    const time = now(), seen = new Set();
    for (const v of vehicles || []) {
      if (!v.id || !Number.isFinite(Number(v.timestamp)) || !Number.isFinite(Number(v.lat)) || !Number.isFinite(Number(v.lon))) continue;
      const id = String(v.id), target = position(v), stamp = Number(v.timestamp);
      if (seen.has(id)) continue;
      seen.add(id);
      let track = tracks.get(id);
      if (!track) {
        track = { vehicle: v, target, stamp, marker: null, motion: null };
        tracks.set(id, track);
      } else if (stamp >= track.stamp) {
        const previous = at(track, time);
        if (track.vehicle.line !== v.line) stop(track);
        if (!same(track.target, target)) {
          // Smoothly catch up to the newest measured position, then hold it.
          // Do not animate a large GPS discontinuity or a long gap in reports.
          const metres = Math.hypot((target[0] - previous[0]) * 111320,
            (target[1] - previous[1]) * 111320 * Math.cos(target[0] * Math.PI / 180));
          const gap = stamp - track.stamp;
          track.motion = track.marker && gap <= 120 && metres < 1500
            ? { from: previous, start: time, duration: Math.min(7000, Math.max(1200, metres / 18 * 1000)) }
            : null;
          track.target = target;
        }
        track.stamp = stamp;
        track.vehicle = v;
      }
      const p = at(track, time);
      if (!visible(track.vehicle, p) && !visible(track.vehicle, track.target)) { stop(track); continue; }
      if (!track.marker) track.marker = makeMarker(track.vehicle, p);
      track.marker.setLatLng(p);
    }
    for (const [id, track] of tracks) if (!seen.has(id)) { stop(track); tracks.delete(id); }
    if (frame === null && [...tracks.values()].some(t => t.marker && t.motion)) frame = requestFrame(tick);
  }
  function dispose() {
    disposed = true;
    if (frame !== null) cancelFrame(frame);
    frame = null;
    for (const track of tracks.values()) stop(track);
    tracks.clear();
  }
  return { sync, dispose };
}
