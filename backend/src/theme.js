const DEFAULT_COLORS = Object.freeze({"bg": "#f7f4f8", "panel": "#fffdfc", "ink": "#211628", "muted": "#706476", "line": "#ded3e2", "field": "#ffffff", "club": "#5b2866", "club-dark": "#35113d", "club-soft": "#f1e9f4", "gold": "#c49a38", "red": "#a33a32", "blue": "#315f87", "header-text": "#fffdf7"});
function validateColors(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !(k in DEFAULT_COLORS))) {
    throw Object.assign(new Error('Ungültige Farbauswahl.'), { statusCode: 400 });
  }
  const result = { ...DEFAULT_COLORS };
  for (const [key, color] of Object.entries(value)) {
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw Object.assign(new Error('Farben müssen als sechsstelliger HEX-Wert angegeben werden.'), { statusCode: 400 });
    result[key] = color.toLowerCase();
  }
  return result;
}
module.exports = { DEFAULT_COLORS, validateColors };
