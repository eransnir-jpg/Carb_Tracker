// Stylized front/back body figures. Each muscle is a <g data-muscle> so it can be colored and hovered.
// Shapes are drawn for the figure's left half (viewer's left) and mirrored around x=100.

const MIRROR = 'translate(200 0) scale(-1 1)';

// [muscle, path, mirrored?]
const FRONT = [
  ['neck', 'M93 54 L107 54 L109 66 L91 66 Z', false],
  ['traps', 'M91 62 L78 70 L91 69 Z', true],
  ['shoulders', 'M77 69 C64 69 55 77 54 92 C54 99 57 103 61 103 C64 93 70 85 80 80 Z', true],
  ['chest', 'M98 75 L82 73 C73 78 67 88 67 99 C71 109 85 113 98 109 Z', true],
  ['biceps', 'M61 106 C56 113 54 125 55 137 C59 139 65 137 67 133 C69 122 69 111 67 105 Z', true],
  ['forearms', 'M55 141 C51 153 48 167 47 181 C51 183 55 183 57 181 C61 167 65 153 66 138 Z', true],
  ['abdominals', 'M87 113 L113 113 L115 168 C109 177 91 177 85 168 Z', false],
  ['abdominals', 'M84 112 L71 108 C69 128 71 150 77 167 L84 168 Z', true],
  ['abductors', 'M76 172 C70 179 68 192 70 206 L80 184 Z', true],
  ['quadriceps', 'M80 184 C70 204 68 232 72 262 C78 268 87 268 92 262 C95 238 95 212 92 194 Z', true],
  ['adductors', 'M92 190 C97 198 99 212 98 236 C96 234 95 228 94 220 C94 208 93 198 92 190 Z', true],
  ['calves', 'M71 282 C66 300 67 326 71 348 L77 348 C78 326 77 300 77 282 Z', true],
];

const BACK = [
  ['neck', 'M93 54 L107 54 L108 62 L92 62 Z', false],
  ['traps', 'M100 58 L82 70 L90 98 L100 118 L110 98 L118 70 Z', false],
  ['shoulders', 'M78 69 C65 69 55 77 54 92 C54 99 57 103 61 103 C64 93 70 86 81 81 Z', true],
  ['upper_back', 'M81 73 L71 80 C68 90 71 99 78 104 L89 100 Z', true],
  ['lats', 'M78 107 C71 114 69 131 74 150 C80 156 90 158 96 156 L96 126 L89 104 Z', true],
  ['lower_back', 'M90 150 L110 150 L112 174 L88 174 Z', false],
  ['triceps', 'M61 106 C56 113 54 125 55 137 C59 139 65 137 67 133 C69 122 69 111 67 105 Z', true],
  ['forearms', 'M55 141 C51 153 48 167 47 181 C51 183 55 183 57 181 C61 167 65 153 66 138 Z', true],
  ['abductors', 'M80 170 L72 175 C69 181 69 188 71 194 L79 180 Z', true],
  ['glutes', 'M99 178 L81 177 C72 185 70 203 75 213 C83 219 94 217 99 211 Z', true],
  ['hamstrings', 'M75 219 C71 236 71 254 75 270 L91 270 C95 252 95 236 94 221 Z', true],
  ['adductors', 'M94 221 C97 230 98 242 97 256 L95 256 C95 244 95 232 94 221 Z', true],
  ['calves', 'M72 280 C65 296 66 318 72 336 C78 340 84 338 86 330 C90 312 88 292 84 280 Z', true],
];

// Non-muscle body parts (neutral).
const BASE_FRONT = `
  <ellipse cx="100" cy="32" rx="17" ry="21"/>
  <ellipse cx="46" cy="190" rx="6" ry="9" transform="rotate(8 46 190)"/>
  <ellipse cx="46" cy="190" rx="6" ry="9" transform="${MIRROR} rotate(8 46 190)"/>
  <path d="M85 171 C90 178 110 178 115 171 L118 186 C112 192 88 192 82 186 Z"/>
  <ellipse cx="82" cy="272" rx="9" ry="7"/>
  <ellipse cx="82" cy="272" rx="9" ry="7" transform="${MIRROR}"/>
  <path d="M80 282 C84 300 84 330 80 350 L77 350 C78 326 78 300 78 282 Z"/>
  <path d="M80 282 C84 300 84 330 80 350 L77 350 C78 326 78 300 78 282 Z" transform="${MIRROR}"/>
  <ellipse cx="76" cy="358" rx="8" ry="6"/>
  <ellipse cx="76" cy="358" rx="8" ry="6" transform="${MIRROR}"/>`;

const BASE_BACK = `
  <ellipse cx="100" cy="32" rx="17" ry="21"/>
  <ellipse cx="46" cy="190" rx="6" ry="9" transform="rotate(8 46 190)"/>
  <ellipse cx="46" cy="190" rx="6" ry="9" transform="${MIRROR} rotate(8 46 190)"/>
  <ellipse cx="83" cy="275" rx="9" ry="6"/>
  <ellipse cx="83" cy="275" rx="9" ry="6" transform="${MIRROR}"/>
  <ellipse cx="78" cy="350" rx="7" ry="10"/>
  <ellipse cx="78" cy="350" rx="7" ry="10" transform="${MIRROR}"/>`;

function figure(parts, base, label) {
  // Group shapes per muscle so the whole muscle highlights together.
  const groups = new Map();
  for (const [m, d, mirrored] of parts) {
    const arr = groups.get(m) || [];
    arr.push(`<path d="${d}"/>`);
    if (mirrored) arr.push(`<path d="${d}" transform="${MIRROR}"/>`);
    groups.set(m, arr);
  }
  const muscles = [...groups]
    .map(([m, paths]) => `<g class="muscle" data-muscle="${m}" tabindex="0">${paths.join('')}</g>`)
    .join('');
  return `
    <figure class="body-fig">
      <svg viewBox="40 6 120 362" role="img" aria-label="${label}">
        <g class="body-base">${base}</g>
        ${muscles}
      </svg>
      <figcaption>${label}</figcaption>
    </figure>`;
}

function renderBodyMap(el) {
  el.innerHTML = figure(FRONT, BASE_FRONT, 'Front') + figure(BACK, BASE_BACK, 'Back');
}

// colorFor(muscle) -> css color or null (neutral)
function paintBodyMap(el, colorFor) {
  for (const g of el.querySelectorAll('.muscle')) {
    const c = colorFor(g.dataset.muscle);
    g.style.fill = c || '';
    g.classList.toggle('empty', !c);
  }
}

export { renderBodyMap, paintBodyMap };
