import './webmcp-privacy';
import { defineTool } from '@nekuda/webmcp-sdk';
import type { Category, DemoController, Garment } from './demo-types';

export type PageToolContext = {
  demo: DemoController;
  ready: boolean;
  scope: string;
  cloudEnabled: boolean;
  showWardrobe: () => void;
  showFit: () => void;
  showSavedFits: () => void;
  inspect: (piece: Garment) => void;
};
let active: { get: () => PageToolContext } | undefined;
export function activateWardrobePageTools(get: () => PageToolContext) {
  const owner = { get }; active = owner;
  return () => { if (active === owner) active = undefined; };
}
function context() {
  const value = active?.get();
  if (!value?.ready) throw new Error('Your wardrobe is not ready. Wait for it to open and try again.');
  return value;
}
const categories = ['All', 'Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories'];
const schema = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const idSchema = { type: 'string', minLength: 1, maxLength: 200 };
function input(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw new Error('Use only the tool’s declared arguments.');
  return value as Record<string, unknown>;
}
function id(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error('Use an exact ID returned by DayWear.');
  return value;
}
const pieceSummary = (piece: Garment) => ({ id: piece.id, name: piece.name, category: piece.category, subtype: piece.subtype, brand: piece.brand, color: piece.color, size: piece.size, material: piece.material, ownership: piece.wardrobeStatus ?? 'owned' });
function pieceIn(current: PageToolContext, value: unknown) {
  const piece = current.demo.allGarments.find(piece => piece.id === id(value));
  if (!piece) throw new Error('This piece is no longer in the open wardrobe. Search again.');
  return piece;
}
function selected(current: PageToolContext) {
  return current.demo.selectedIds.map(id => current.demo.allGarments.find(piece => piece.id === id)).filter((piece): piece is Garment => Boolean(piece));
}
const annotations = { readOnlyHint: false, untrustedContentHint: true };
export const wardrobePageTools = [
  defineTool({
    stableKey: 'daywear.search_pieces', name: 'daywear_search_pieces',
    description: 'Find pieces in the open wardrobe by text, category and ownership. Use to choose clothes; updates the visible grid and returns bounded matching summaries.',
    inputSchema: schema({ query: { type: 'string', maxLength: 200 }, category: { type: 'string', enum: categories }, ownership: { type: 'string', enum: ['all', 'owned', 'wishlist'] }, limit: { type: 'integer', minimum: 1, maximum: 50 } }), annotations,
    execute(value) {
      const args = input(value, ['query', 'category', 'ownership', 'limit']);
      if (args.query !== undefined && (typeof args.query !== 'string' || args.query.length > 200)) throw new Error('Use search text up to 200 characters.');
      if (args.category !== undefined && (typeof args.category !== 'string' || !categories.includes(args.category))) throw new Error('Choose a supported clothing category.');
      if (args.ownership !== undefined && (typeof args.ownership !== 'string' || !['all', 'owned', 'wishlist'].includes(args.ownership))) throw new Error('Choose all, owned or wishlist.');
      if (args.limit !== undefined && (!Number.isInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 50)) throw new Error('Limit must be between 1 and 50.');
      const current = context(); const query = String(args.query ?? ''); const category = String(args.category ?? 'All'); const ownership = (args.ownership ?? 'all') as 'all' | 'owned' | 'wishlist';
      const pieces = current.demo.allGarments.filter(piece => (category === 'All' || piece.category === category) && (ownership === 'all' || (piece.wardrobeStatus ?? 'owned') === ownership) && [piece.name, piece.brand, piece.color, piece.category, piece.subtype, piece.material, piece.size].join(' ').toLowerCase().includes(query.toLowerCase()));
      current.demo.setQuery(query); current.demo.toggleCategory('All');
      if (category !== 'All') current.demo.toggleCategory(category as Category);
      current.demo.setWardrobeFilter(ownership); current.showWardrobe();
      return { pieces: pieces.slice(0, Number(args.limit ?? 25)).map(pieceSummary), total: pieces.length, uiEffect: 'The wardrobe grid now shows these filters.', ...(pieces.length ? {} : { note: 'No pieces match. Your wardrobe is unchanged.' }) };
    },
  }),
  defineTool({
    stableKey: 'daywear.inspect_piece', name: 'daywear_inspect_piece',
    description: 'Inspect one exact piece from the open wardrobe. Use after searching; opens its detail view and returns clothing details and available-view metadata.',
    inputSchema: schema({ id: idSchema }, ['id']), annotations,
    execute(value) {
      const args = input(value, ['id']); const current = context(); const piece = pieceIn(current, args.id); current.inspect(piece);
      return { piece: pieceSummary(piece), sourceUrl: piece.sourceUrl, estimatedAngles: piece.estimatedAngles === true, estimatedRotation16: piece.estimatedRotation16 === true, availableAngleIndexes: Object.keys(piece.angleImages ?? {}), availableRotation16Indexes: Object.keys(piece.rotation16Images ?? {}), hasObservedBack: Boolean(piece.backImage), uiEffect: 'Piece details are open.', note: 'Estimated views do not establish physical fit or hidden construction.' };
    },
  }),
  defineTool({
    stableKey: 'daywear.read_fit', name: 'daywear_get_current_fit',
    description: 'Read the currently selected outfit. Use to understand what is already in Your Fit; opens the fit tray and returns selected pieces without saving or generating.',
    inputSchema: schema({}), annotations,
    execute(value) { input(value, []); const current = context(); current.showFit(); return { pieces: selected(current).map(pieceSummary), itemIds: [...current.demo.selectedIds], uiEffect: 'Your Fit is open.', ...(current.demo.selectedIds.length ? {} : { note: 'Your Fit is empty.' }) }; },
  }),
  defineTool({
    stableKey: 'daywear.build_fit', name: 'daywear_build_fit',
    description: 'Build Your Fit from exact wardrobe piece IDs. Use when the user wants a composition; replaces only the current selection, opens the fit tray and returns the selected pieces. Does not save or generate.',
    inputSchema: schema({ itemIds: { type: 'array', minItems: 1, maxItems: 30, uniqueItems: true, items: idSchema } }, ['itemIds']), annotations,
    execute(value) {
      const args = input(value, ['itemIds']);
      if (!Array.isArray(args.itemIds) || !args.itemIds.length || args.itemIds.length > 30 || new Set(args.itemIds).size !== args.itemIds.length) throw new Error('Choose 1 to 30 distinct piece IDs.');
      const current = context(); const pieces = args.itemIds.map(value => pieceIn(current, value));
      current.demo.selectPieces(pieces.map(piece => piece.id), { allowMultiplePerCategory: true }); current.showFit();
      return { pieces: pieces.map(pieceSummary), itemIds: pieces.map(piece => piece.id), saved: false, uiEffect: 'Your Fit now contains this composition.' };
    },
  }),
  defineTool({
    stableKey: 'daywear.list_fits', name: 'daywear_list_saved_fits',
    description: 'Find saved fits in the open wardrobe. Use to choose a previous outfit; opens Saved fits and returns bounded names, IDs and piece selections.',
    inputSchema: schema({ query: { type: 'string', maxLength: 200 }, limit: { type: 'integer', minimum: 1, maximum: 50 } }), annotations,
    execute(value) {
      const args = input(value, ['query', 'limit']);
      if (args.query !== undefined && (typeof args.query !== 'string' || args.query.length > 200)) throw new Error('Use search text up to 200 characters.');
      if (args.limit !== undefined && (!Number.isInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 50)) throw new Error('Limit must be between 1 and 50.');
      const current = context(); const fits = current.demo.looks.filter(fit => `${fit.name} ${fit.note ?? ''}`.toLowerCase().includes(String(args.query ?? '').toLowerCase())); current.showSavedFits();
      return { fits: fits.slice(0, Number(args.limit ?? 25)).map(fit => ({ id: fit.id, name: fit.name, itemIds: fit.itemIds, note: fit.note, favorite: fit.favorite })), total: fits.length, uiEffect: 'Saved fits is open.', ...(fits.length ? {} : { note: 'No saved fits match.' }) };
    },
  }),
  defineTool({
    stableKey: 'daywear.open_fit', name: 'daywear_open_saved_fit',
    description: 'Open a saved fit using its exact ID. Use to wear or adjust an existing outfit; loads its available pieces into Your Fit and returns missing-piece warnings. Does not generate or overwrite the saved fit.',
    inputSchema: schema({ id: idSchema }, ['id']), annotations,
    execute(value) {
      const args = input(value, ['id']); const current = context(); const fit = current.demo.looks.find(fit => fit.id === id(args.id));
      if (!fit) throw new Error('This fit is no longer saved. List saved fits again.');
      if (fit.inspirationImage) throw new Error('This is an inspiration preview without a piece composition. Open it manually in Saved fits.');
      const available = new Set([...current.demo.allGarments, ...(fit.pieces ?? [])].map(piece => piece.id));
      current.demo.loadLook(fit.id); current.showFit();
      return { id: fit.id, name: fit.name, itemIds: fit.itemIds.filter(id => available.has(id)), missingPieceIds: fit.itemIds.filter(id => !available.has(id)), uiEffect: 'The saved composition is loaded into Your Fit.' };
    },
  }),
  defineTool({
    stableKey: 'daywear.save_fit', name: 'daywear_save_current_fit',
    description: 'Save the current outfit when the user requests it. Use after reviewing Your Fit; saves through the existing wardrobe controller, opens Saved fits and returns the fit ID with honest pending-sync status. Does not generate images.',
    inputSchema: schema({ name: { type: 'string', minLength: 1, maxLength: 80 } }, ['name']), annotations,
    async execute(value) {
      const args = input(value, ['name']);
      if (typeof args.name !== 'string' || !args.name.trim() || args.name.length > 80) throw new Error('Give the fit a name of 1 to 80 characters.');
      const current = context(); const ids = selected(current).map(piece => piece.id);
      if (!ids.length) throw new Error('Your Fit is empty. Choose pieces before saving.');
      const session = active; current.demo.saveLook(args.name, ids); current.showSavedFits();
      for (let attempt = 0; attempt < 60; attempt++) {
        if (active !== session || context().scope !== current.scope) throw new Error('The open account changed. Check Saved fits in the current account.');
        const fit = context().demo.looks.find(fit => fit.source === 'saved' && fit.itemIds.length === ids.length && ids.every(id => fit.itemIds.includes(id)));
        if (fit) return { id: fit.id, name: fit.name, itemIds: fit.itemIds, persistence: 'Saved in the open workspace. Device persistence is queued by the app.', cloudSync: current.cloudEnabled ? 'Queued through the existing private sync flow. Check sync status before closing.' : 'This is a local workspace.', uiEffect: 'Saved fits is open.', generated: false };
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('The save result is not visible yet. Check Saved fits before retrying.');
    },
  }),
];
