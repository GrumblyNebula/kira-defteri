const Appearance = (() => {
  const key = 'kira-defteri.appearance';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const choices = ['system', 'light', 'dark', 'glass', 'glass-light', 'glass-dark'];
  let preference = 'glass'; // varsayılan: cam · cihaz ayarı
  try {
    const stored = localStorage.getItem(key);
    if (choices.includes(stored)) preference = stored;
  } catch {}

  function apply() {
    const automatic = preference === 'system' || preference === 'glass';
    const theme = automatic ? (system.matches ? 'dark' : 'light') : preference.replace('glass-', '');
    const glass = preference.startsWith('glass');
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.surface = glass ? 'glass' : 'solid';
    document.querySelector('meta[name="theme-color"]').content = glass
      ? theme === 'dark'
        ? '#151b25'
        : '#f4f5f7'
      : theme === 'dark'
        ? '#18202a'
        : '#ffffff';
  }

  apply();
  system.addEventListener('change', apply);
  return {
    get preference() {
      return preference;
    },
    set(value) {
      if (!choices.includes(value)) return;
      preference = value;
      try {
        localStorage.setItem(key, preference);
      } catch {}
      apply();
    },
  };
})();
