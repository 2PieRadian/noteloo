// Maps static Midnight Aurora palette literals in compiled CSS to live --noteloo-* theme variables
// so changing any platform color in Settings updates every page, modal, button, and control immediately.
const TOKEN_MAP = [
  { hexes: ['8b5cf6'], rgb: '139 92 246', commaRgb: '139,\\s*92,\\s*246', varName: '--noteloo-primary' },
  { hexes: ['7c3aed'], rgb: '124 58 237', commaRgb: '124,\\s*58,\\s*237', varName: '--noteloo-primary-hover' },
  { hexes: ['c4b5fd', 'a78bfa'], rgb: '196 181 253', commaRgb: '196,\\s*181,\\s*253', varName: '--noteloo-primary-soft' },
  { hexes: [], rgb: '167 139 250', commaRgb: '167,\\s*139,\\s*250', varName: '--noteloo-primary-soft' },

  { hexes: ['22d3ee'], rgb: '34 211 238', commaRgb: '34,\\s*211,\\s*238', varName: '--noteloo-secondary' },
  { hexes: ['06b6d4'], rgb: '6 182 212', commaRgb: '6,\\s*182,\\s*212', varName: '--noteloo-secondary-hover' },
  { hexes: ['67e8f9'], rgb: '103 232 249', commaRgb: '103,\\s*232,\\s*249', varName: '--noteloo-secondary-soft' },

  { hexes: ['09090b', '0b0b0f', '0b0b10'], rgb: '9 9 11', commaRgb: '9,\\s*9,\\s*11', varName: '--noteloo-background' },
  { hexes: [], rgb: '11 11 15', commaRgb: '11,\\s*11,\\s*15', varName: '--noteloo-background' },
  { hexes: [], rgb: '11 11 16', commaRgb: '11,\\s*11,\\s*16', varName: '--noteloo-background' },

  { hexes: ['121216', '121218', '16161c'], rgb: '18 18 22', commaRgb: '18,\\s*18,\\s*22', varName: '--noteloo-elevated' },
  { hexes: [], rgb: '18 18 24', commaRgb: '18,\\s*18,\\s*24', varName: '--noteloo-elevated' },
  { hexes: [], rgb: '22 22 28', commaRgb: '22,\\s*22,\\s*28', varName: '--noteloo-elevated' },

  { hexes: ['1c1c23', '1c1c24'], rgb: '28 28 35', commaRgb: '28,\\s*28,\\s*35', varName: '--noteloo-panel' },
  { hexes: [], rgb: '28 28 36', commaRgb: '28,\\s*28,\\s*36', varName: '--noteloo-panel' },
  { hexes: ['252530', '23232d', '262631', '27272f'], rgb: '37 37 48', commaRgb: '37,\\s*37,\\s*48', varName: '--noteloo-panel-hover' },
  { hexes: [], rgb: '35 35 45', commaRgb: '35,\\s*35,\\s*45', varName: '--noteloo-panel-hover' },
  { hexes: [], rgb: '38 38 49', commaRgb: '38,\\s*38,\\s*49', varName: '--noteloo-panel-hover' },
  { hexes: [], rgb: '39 39 47', commaRgb: '39,\\s*39,\\s*47', varName: '--noteloo-panel-hover' },

  { hexes: ['292933', '24242e'], rgb: '41 41 51', commaRgb: '41,\\s*41,\\s*51', varName: '--noteloo-border' },
  { hexes: [], rgb: '36 36 46', commaRgb: '36,\\s*36,\\s*46', varName: '--noteloo-border' },
  { hexes: ['3f3f4e', '3f3f46'], rgb: '63 63 78', commaRgb: '63,\\s*63,\\s*78', varName: '--noteloo-border-hover' },
  { hexes: [], rgb: '63 63 70', commaRgb: '63,\\s*63,\\s*70', varName: '--noteloo-border-hover' },

  { hexes: ['e4e4e7', 'f4f4f5'], rgb: '228 228 231', commaRgb: '228,\\s*228,\\s*231', varName: '--noteloo-text-primary' },
  { hexes: [], rgb: '244 244 245', commaRgb: '244,\\s*244,\\s*245', varName: '--noteloo-text-primary' },

  { hexes: ['a1a1aa'], rgb: '161 161 170', commaRgb: '161,\\s*161,\\s*170', varName: '--noteloo-text-secondary' },
  { hexes: ['71717a', '52525b'], rgb: '113 113 122', commaRgb: '113,\\s*113,\\s*122', varName: '--noteloo-text-muted' },
  { hexes: [], rgb: '82 82 91', commaRgb: '82,\\s*82,\\s*91', varName: '--noteloo-text-muted' },

  { hexes: ['22c55e'], rgb: '34 197 94', commaRgb: '34,\\s*197,\\s*94', varName: '--noteloo-success' },
  { hexes: ['86efac', '4ade80'], rgb: '134 239 172', commaRgb: '134,\\s*239,\\s*172', varName: '--noteloo-success-soft' },
  { hexes: [], rgb: '74 222 128', commaRgb: '74,\\s*222,\\s*128', varName: '--noteloo-success-soft' },

  { hexes: ['f59e0b'], rgb: '245 158 11', commaRgb: '245,\\s*158,\\s*11', varName: '--noteloo-warning' },
  { hexes: ['fcd34d'], rgb: '252 211 77', commaRgb: '252,\\s*211,\\s*77', varName: '--noteloo-warning-soft' },

  { hexes: ['ef4444'], rgb: '239 68 68', commaRgb: '239,\\s*68,\\s*68', varName: '--noteloo-error' },
  { hexes: ['dc2626'], rgb: '220 38 38', commaRgb: '220,\\s*38,\\s*38', varName: '--noteloo-error-hover' },
  { hexes: ['fca5a5'], rgb: '252 165 165', commaRgb: '252,\\s*165,\\s*165', varName: '--noteloo-error-soft' },
];

const REWRITE_RULES = TOKEN_MAP.flatMap((entry) => {
  const rules = [
    {
      pattern: new RegExp(`rgb\\(${entry.rgb}(\\s*\\/[^)]*)\\)`, 'gi'),
      replacement: `rgb(var(${entry.varName}-rgb)$1)`,
    },
    {
      pattern: new RegExp(`rgb\\(${entry.rgb}\\)`, 'gi'),
      replacement: `var(${entry.varName})`,
    },
    {
      pattern: new RegExp(`rgba\\(${entry.commaRgb},\\s*([^)]+)\\)`, 'gi'),
      replacement: `rgb(var(${entry.varName}-rgb) / $1)`,
    },
  ];
  for (const hex of entry.hexes) {
    rules.push({
      pattern: new RegExp(`#${hex}\\b`, 'gi'),
      replacement: `var(${entry.varName})`,
    });
  }
  return rules;
});

function notelooThemeVarsPlugin() {
  return {
    postcssPlugin: 'noteloo-theme-vars',
    Declaration(decl) {
      if (decl.prop.startsWith('--noteloo-')) return;
      if (decl.parent && decl.parent.type === 'rule' && decl.parent.selector === ':root') return;
      let val = decl.value;
      let changed = false;
      for (let i = 0; i < REWRITE_RULES.length; i++) {
        const rule = REWRITE_RULES[i];
        if (rule.pattern.test(val)) {
          rule.pattern.lastIndex = 0;
          val = val.replace(rule.pattern, rule.replacement);
          changed = true;
        }
      }
      if (changed) {
        decl.value = val;
      }
    },
  };
}
notelooThemeVarsPlugin.postcss = true;

module.exports = {
  plugins: [require('tailwindcss'), notelooThemeVarsPlugin(), require('autoprefixer')],
};
