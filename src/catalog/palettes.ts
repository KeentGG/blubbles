// Three palettes of sixteen. A palette keeps one app's blubs looking like one set.
// Seeds pick from these lists, so changing one changes stored seeds: add a recipe instead.
export interface Palette {
  id: string;
  label: string;
  colors: readonly string[];
}

export const PALETTES: readonly Palette[] = [
  {
    id: 'gumdrop',
    label: 'Gumdrop',
    colors: [
      'red', 'coral', 'orange', 'amber',
      'lemon', 'lime', 'green', 'turquoise',
      'sky', 'blue', 'indigo', 'purple',
      'pink', 'rose', 'brown', 'grey',
    ],
  },
  {
    id: 'marshmallow',
    label: 'Marshmallow',
    colors: [
      'strawberry', 'blush', 'peach', 'apricot',
      'butter', 'pistachio', 'mint', 'seafoam',
      'powder', 'periwinkle', 'lavender', 'lilac',
      'bubblegum', 'vanilla', 'cocoa', 'dove',
    ],
  },
  {
    id: 'kiln',
    label: 'Kiln',
    colors: [
      'rust', 'terracotta', 'ochre', 'sand',
      'olive', 'moss', 'sage', 'pine',
      'teal', 'slate', 'denim', 'plum',
      'mulberry', 'adobe', 'walnut', 'charcoal',
    ],
  },
];

export const DEFAULT_PALETTE = 'gumdrop';

export const PALETTE_BY_ID = new Map<string, Palette>(PALETTES.map((palette) => [palette.id, palette]));
