(() => {
  const section = document.querySelector('.download-stats');
  const formats = [
    ['Windows · .exe', /-win-[\w]+\.exe$/i],
    ['Linux · AppImage', /-linux-[\w]+\.AppImage$/i],
    ['Linux · .deb', /-linux-[\w]+\.deb$/i],
    ['macOS · Apple Silicon', /-mac-arm64\.dmg$/i],
    ['macOS · Intel', /-mac-x64\.dmg$/i],
    ['Android · .apk', /^skAItch-Survey-.+\.apk$/i],
  ];

  async function loadStats() {
    const counts = new Map();
    for (let page = 1; ; page++) {
      const response = await fetch(`https://api.github.com/repos/skaitch/skaitch/releases?per_page=100&page=${page}`);
      if (!response.ok) return;
      const releases = await response.json();
      for (const release of releases) {
        if (release.draft) continue;
        for (const asset of release.assets) {
          const match = formats.find(([, pattern]) => pattern.test(asset.name));
          if (!match || !Number.isSafeInteger(asset.download_count)) continue;
          const [label] = match;
          counts.set(label, (counts.get(label) || 0) + asset.download_count);
        }
      }
      if (releases.length < 100) break;
    }
    if (!counts.size) return;

    const list = document.querySelector('#dl-breakdown');
    let total = 0;
    for (const [label] of formats) {
      if (!counts.has(label)) continue;
      const row = document.createElement('div');
      const term = document.createElement('dt');
      const value = document.createElement('dd');
      term.textContent = label;
      value.textContent = counts.get(label);
      total += counts.get(label);
      row.append(term, value);
      list.append(row);
    }
    document.querySelector('#dl-count').textContent = total;
    section.hidden = false;
  }

  // Fetch only when the visitor approaches downloads. Keep incomplete totals hidden.
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    loadStats().catch(() => {});
  }, { rootMargin: '300px' });
  observer.observe(document.querySelector('#download'));
})();
