// Gregorian Easter Sunday (Meeus/Jones/Butcher), expressed as a UTC calendar day.
function easterSunday(year) {
  const cycle = year % 19;
  const century = Math.floor(year / 100);
  const remainder = year % 100;
  const correction = Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3);
  const moon = (19 * cycle + century - Math.floor(century / 4) - correction + 15) % 30;
  const weekday = (32 + 2 * (century % 4) + 2 * Math.floor(remainder / 4) - moon - remainder % 4) % 7;
  const adjustment = Math.floor((cycle + 11 * moon + 22 * weekday) / 451);
  const date = moon + weekday - 7 * adjustment + 114;
  return Date.UTC(year, Math.floor(date / 31) - 1, date % 31 + 1);
}

function seasonalThemes(now) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  const today = Date.UTC(year, month, day);
  const themes = [];
  if (month === 11 || month === 0) themes.push('snow');
  if (month === 11 && day >= 17 && day <= 27) themes.push('christmas');
  if ((month === 11 && day >= 28) || (month === 0 && day === 1)) themes.push('newyear');
  if (Math.abs(today - easterSunday(year)) <= 7 * 86400000) themes.push('easter');
  if ((month === 9 && day >= 24) || (month === 10 && day <= 7)) themes.push('halloween');
  return themes;
}

let decorationObserver;

function updateSeasonalDecorations() {
  const layer = document.getElementById('seasonal');
  const themes = seasonalThemes(new Date());
  const key = themes.join(' ');
  if (layer.dataset.themes === key) return;
  layer.dataset.themes = key;
  layer.replaceChildren();
  decorationObserver?.disconnect();
  if (themes.includes('halloween') || themes.includes('snow')) {
    const shell = layer.nextElementSibling;
    const selectors = ['[data-modifier="DOUBLE"]', '[data-segment="7"]', '[data-segment="11"]',
      '[data-segment="19"]', '#openThrowButton'];
    const sizes = selectors.map(() => 16 + Math.random() * 48);
    const applySizes = () => selectors.forEach((selector, index) => {
      shell.querySelector(selector)?.style.setProperty('--web-size', sizes[index] + 'px');
    });
    applySizes();
    decorationObserver = new MutationObserver(applySizes);
    decorationObserver.observe(shell, { childList: true, subtree: true });
  }
  if (themes.includes('christmas') || themes.includes('easter')) {
    const shell = layer.nextElementSibling;
    for (let index = 0; index < 5; index++) {
      shell.style.setProperty('--ball-size-' + index, 0.5 + Math.random() * 1.5);
      shell.style.setProperty('--ball-hue-' + index, Math.random() * 360 + 'deg');
    }
  }
  const motifs = {
    snow: ['•', '❄', '•', '•', '❅'],
    christmas: ['🎄', '⭐', '🎁'],
    newyear: [''],
    easter: ['🐣', '🌷', '🐰'],
    halloween: ['🎃', '🦇', '👻']
  };
  if (themes.includes('easter')) {
    for (let index = 0; index < 24; index++) {
      const egg = document.createElement('span');
      egg.className = 'easter-egg';
      egg.style.left = (5 + index * 37 % 86) + '%';
      egg.style.animationDuration = (14 + index % 7) + 's';
      egg.style.animationDelay = -index * 1.37 + 's';
      egg.style.color = 'hsl(' + Math.random() * 360 + 'deg 78% 68%)';
      const scale = 0.5 + Math.random() * 1.5;
      egg.style.width = 16 * scale + 'px';
      egg.style.height = 22 * scale + 'px';
      layer.append(egg);
    }
  }
  for (const theme of themes) {
    const count = theme === 'snow' ? 44 : theme === 'newyear' ? 18 : 12;
    for (let index = 0; index < count; index++) {
      const particle = document.createElement('span');
      particle.className = theme;
      particle.textContent = motifs[theme][index % motifs[theme].length];
      const duration = 18 + index % 9 * 2;
      particle.style.left = ((index * 37 + 4) % 94) + '%';
      particle.style.top = ((index * 23 + 5) % 89) + '%';
      if (['christmas', 'easter', 'halloween'].includes(theme)) {
        // Keep a few motifs near the outer edges, even on densely populated boards.
        particle.style.left = (2 + index % 4) + '%';
        particle.style.top = (5 + Math.floor(index / 2) * 16) + '%';
      }
      if ((['christmas', 'easter', 'halloween'].includes(theme)) && index % 2) {
        particle.style.left = 'auto';
        particle.style.right = (2 + (index - 1) % 4) + '%';
      }
      particle.style.animationDuration = duration + 's';
      particle.style.animationDelay = -(index * 7 % duration) + 's';
      if (theme === 'halloween' && particle.textContent === '🦇') {
        particle.classList.add('bat');
        particle.style.animationDuration = (12 + index) + 's';
        particle.style.animationDelay = -index * 1.6 + 's';
      }
      if (theme === 'newyear') {
        particle.style.top = (12 + Math.floor(index / 6) * 32 + index % 3 * 4) + '%';
        particle.style.left = (9 + index % 6 * 16) + '%';
        particle.style.animationDuration = '5s';
        particle.style.animationDelay = -index * 1.37 + 's';
        particle.style.color = ['#ffb52e', '#e44975', '#29bacc', '#9764ee', '#38bd77'][index % 5];
        for (let ray = 0; ray < 16; ray++) {
          const spark = document.createElement('i');
          spark.style.transform = 'rotate(' + ray * 22.5 + 'deg)';
          particle.append(spark);
        }
      }
      layer.append(particle);
    }
  }
}

let snowView;
let snowStarted;

function updateSnowCover() {
  const layer = document.getElementById('seasonal');
  if (!layer.dataset.themes.split(' ').includes('snow')) {
    if (snowView !== undefined) {
      layer.nextElementSibling.classList.remove('snow-covered');
      layer.nextElementSibling.style.removeProperty('--snow-depth');
    }
    snowView = undefined;
    return;
  }
  const shell = layer.nextElementSibling;
  const view = shell.querySelector('.throw-card') ? 'throw' :
    shell.querySelector('.chalkboard') ? 'chalk' : shell.querySelector('.tabs .is-active')?.dataset.tab || 'boards';
  const now = performance.now();
  if (view !== snowView) {
    snowView = view;
    snowStarted = now;
  }
  const coverage = Math.min(1, (now - snowStarted) / 3600000);
  shell.style.setProperty('--snow-depth', coverage * 125 + '%');
  shell.classList.toggle('snow-covered', coverage >= 0.6);
}

if (typeof document !== 'undefined') {
  updateSeasonalDecorations();
  updateSnowCover();
  setInterval(updateSnowCover, 1000);
  setInterval(updateSeasonalDecorations, 60000);
  document.addEventListener('visibilitychange', updateSeasonalDecorations);
}
