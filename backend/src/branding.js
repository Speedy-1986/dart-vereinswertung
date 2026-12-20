const sax = require('sax');
const MAX_LOGO_BYTES = 512 * 1024;
function invalid(message) { throw Object.assign(new Error(message), { statusCode: 400 }); }
function validateName(name, field) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || /[\x00-\x1f\x7f]/.test(name)) {
    invalid('Bitte einen '+field+' mit 1 bis 120 Zeichen eingeben.');
  }
  return name.trim();
}
function validateClubName(name) { return validateName(name, 'Vereinsnamen'); }
function validateDepartmentName(name) { return validateName(name, 'Abteilungsnamen'); }
function validateLogo(upload) {
  if (!upload || typeof upload.name !== 'string' || !/\.svg$/i.test(upload.name)) invalid('Nur SVG-Dateien sind als Vereinslogo erlaubt.');
  const svg = upload.svg;
  if (typeof svg !== 'string' || !svg.trim() || Buffer.byteLength(svg) > MAX_LOGO_BYTES) invalid('Die SVG-Datei darf maximal 512 KB groß sein.');
  const tags = new Set('svg g defs title desc metadata path rect circle ellipse line polyline polygon text tspan textPath use symbol clipPath mask pattern linearGradient radialGradient stop style filter feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence'.split(' '));
  function safeValue(value) {
    if (/[\\@]|\/\*|(?:https?:|data:|javascript:|vbscript:|expression\s*\()/i.test(value)) invalid('Das SVG darf keine externen Inhalte oder aktiven Funktionen enthalten.');
    const remainder = value.replace(/url\(\s*['"]?#[\w:.-]+['"]?\s*\)/gi, '');
    if (/url\s*\(/i.test(remainder)) invalid('Im SVG sind nur interne Bildverweise erlaubt.');
  }
  const parser = sax.parser(true, { xmlns: true, strictEntities: true });
  let depth = 0, roots = 0, styleDepth = 0;
  parser.onerror = () => invalid('Die Datei ist kein gültiges SVG.');
  parser.ondoctype = parser.onsgmldeclaration = () => invalid('Bitte ein SVG ohne Dokumenttyp- oder Entity-Deklaration verwenden.');
  parser.onprocessinginstruction = instruction => { if (instruction.name !== 'xml') invalid('Externe SVG-Anweisungen sind nicht erlaubt.'); };
  parser.onopentag = node => {
    if (!depth && (++roots !== 1 || node.local !== 'svg' || node.uri !== 'http://www.w3.org/2000/svg')) invalid('Die Datei muss ein SVG-Bild enthalten.');
    if (!tags.has(node.local) || node.uri !== 'http://www.w3.org/2000/svg') invalid('Das SVG enthält nicht unterstützte oder aktive Elemente.');
    depth++;
    if (depth > 100) invalid('Das SVG ist zu stark verschachtelt.');
    if (node.local === 'style') styleDepth = depth;
    for (const attr of Object.values(node.attributes)) {
      if (attr.prefix === 'xmlns' || attr.name === 'xmlns') continue;
      if (/^on/i.test(attr.local) || attr.name === 'xml:base') invalid('Aktive SVG-Inhalte sind nicht erlaubt.');
      if (attr.local === 'href' && !/^#[\w:.-]+$/.test(attr.value)) invalid('Im SVG sind nur interne Bildverweise erlaubt.');
      safeValue(attr.value);
    }
  };
  parser.ontext = parser.oncdata = text => { if (styleDepth) safeValue(text); };
  parser.onclosetag = () => { if (styleDepth === depth) styleDepth = 0; depth--; };
  try { parser.write(svg).close(); } catch (error) { if (error.statusCode) throw error; invalid('Die Datei ist kein gültiges SVG.'); }
  if (roots !== 1) invalid('Die Datei muss ein SVG-Bild enthalten.');
  return svg;
}
module.exports = { validateClubName, validateDepartmentName, validateLogo, MAX_LOGO_BYTES };
