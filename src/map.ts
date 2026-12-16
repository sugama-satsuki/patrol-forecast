/** MachGL（Geolonia の地図ライブラリ）を CDN から読み、巡回の層を載せる。 */

export const MACH_GL_URL = 'https://cdn.geolonia.com/machgl/main/';

export interface MapMouseEvent {
  point: { x: number; y: number };
  lngLat: { lng: number; lat: number };
}

export interface MachMap {
  on(type: string, listener: (ev: never) => void): void;
  once(type: string, listener: (ev: never) => void): void;
  addSource(id: string, source: object): void;
  getSource(id: string): { setData(data: unknown): void } | undefined;
  addLayer(layer: object, beforeId?: string): void;
  getLayer(id: string): unknown;
  setPaintProperty(layerId: string, name: string, value: unknown): void;
  setStyle(style: string): void;
  getStyle?(): { layers?: Array<{ id: string; type: string }> };
  fitBounds(bounds: [[number, number], [number, number]], options?: object): void;
  flyTo(options: object): void;
  queryRenderedFeatures(point: [number, number], options?: { layers?: string[] }): Array<{ layer?: { id: string }; properties: Record<string, unknown> }>;
  getCanvas(): HTMLCanvasElement;
  project(lngLat: [number, number]): { x: number; y: number };
  resize(): void;
}

interface MachGlModule {
  Map: new (options: object) => MachMap;
}

export function loadMachGl(url: string = MACH_GL_URL): Promise<MachGlModule> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = () => {
      const mod = (window as { MachGL?: MachGlModule }).MachGL;
      if (mod && typeof mod.Map === 'function') resolve(mod);
      else reject(new Error('地図ライブラリの形が想定と違います'));
    };
    script.onerror = () => reject(new Error('地図ライブラリを読み込めませんでした'));
    document.head.append(script);
  });
}

export type BasemapKind = 'plain' | 'detail' | 'photo';

export const BASEMAPS: Array<{ kind: BasemapKind; name: string }> = [
  { kind: 'plain', name: '白地図' },
  { kind: 'detail', name: '詳しい地図' },
  { kind: 'photo', name: '航空写真' },
];

const STYLE_URLS: Record<BasemapKind, { day: string; night: string }> = {
  plain: { day: 'https://geoloniamaps.github.io/hakuchizu-mapstyle/style.json', night: 'https://geoloniamaps.github.io/driving-dark-style/style.json' },
  detail: { day: 'https://geoloniamaps.github.io/basic/style.json', night: 'https://geoloniamaps.github.io/midnight/style.json' },
  photo: { day: 'https://geoloniamaps.github.io/hakuchizu-mapstyle/style.json', night: 'https://geoloniamaps.github.io/driving-dark-style/style.json' },
};

export function styleUrl(kind: BasemapKind, night: boolean): string {
  return STYLE_URLS[kind][night ? 'night' : 'day'];
}

const PHOTO_TILES = 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg';
const PHOTO_ATTRIBUTION = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル（シームレス空中写真）</a>';

export function createMap(lib: MachGlModule, container: HTMLElement, apiKey: string, style: string): MachMap {
  return new lib.Map({
    container,
    style,
    apiKey,
    lang: 'ja',
    center: [127.69, 26.215],
    zoom: 12.5,
    pitch: 50,
    maxPitch: 70,
    bearing: -15,
    maxFrameRate: 60,
    attributionControl: { compact: true },
  });
}

export const COLORS = {
  accent: '#2f6fed',
  incident: '#e5484d',
  ramp: ['#cce3fd', '#6aabf1', '#2370cd', '#0e3d7e'],
  visit: '#1f9d63',
  avoid: '#6b7280',
  highlight: '#ffb703',
};

const EMPTY = { type: 'FeatureCollection', features: [] };

/** 巡回の層を載せる（デザインを替えると消えるので、そのたびに呼ぶ） */
export function addPatrolLayers(map: MachMap, opts: { dark: boolean; photo: boolean }): void {
  const firstSymbol = map.getStyle?.()?.layers?.find((l) => l.type === 'symbol')?.id;
  if (opts.photo) {
    map.addSource('photo', { type: 'raster', tiles: [PHOTO_TILES], tileSize: 256, minzoom: 2, maxzoom: 18, attribution: PHOTO_ATTRIBUTION });
    map.addLayer(
      {
        id: 'photo', type: 'raster', source: 'photo',
        paint: opts.dark ? { 'raster-brightness-max': 0.38, 'raster-saturation': -0.55 } : { 'raster-brightness-max': 1, 'raster-saturation': 0.05 },
      },
      firstSymbol,
    );
  }
  for (const id of ['history', 'highlight', 'columns', 'route', 'user-spots', 'spot-hits', 'spots', 'incidents']) map.addSource(id, { type: 'geojson', data: EMPTY });

  map.addLayer({
    id: 'highlight', type: 'circle', source: 'highlight',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['+', ['*', 0.45, ['get', 'r']], 5], 14, ['+', ['get', 'r'], 7]],
      'circle-color': COLORS.highlight,
      'circle-opacity': 0.95,
      'circle-stroke-color': opts.dark ? '#0b1220' : '#ffffff',
      'circle-stroke-width': 1,
    },
  });
  map.addLayer({
    id: 'history', type: 'circle', source: 'history',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['*', 0.45, ['get', 'r']], 14, ['get', 'r']],
      'circle-color': ['interpolate', ['linear'], ['get', 'v'], 0, COLORS.ramp[1], 0.5, COLORS.ramp[2], 1, COLORS.ramp[3]],
      'circle-opacity': 0.62,
      'circle-stroke-color': opts.dark ? '#0b1220' : '#ffffff',
      'circle-stroke-width': 1,
    },
  });

  map.addLayer({
    id: 'highlight-labels', type: 'symbol', source: 'highlight',
    layout: { 'text-field': ['concat', ['to-string', ['get', 'rank']], '位'], 'text-size': 13, 'text-offset': [0, -2.3], 'text-allow-overlap': true },
    paint: { 'text-color': opts.dark ? '#ffe08a' : '#7a4b00', 'text-halo-color': opts.dark ? '#0b1220' : '#ffffff', 'text-halo-width': 2 },
  });

  map.addLayer({
    id: 'columns', type: 'fill-extrusion', source: 'columns',
    paint: {
      'fill-extrusion-height': ['get', 'h'],
      'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'r'], 0, COLORS.ramp[0], 0.35, COLORS.ramp[1], 0.7, COLORS.ramp[2], 1, COLORS.ramp[3]],
      'fill-extrusion-opacity': 0.82,
      'fill-extrusion-vertical-gradient': true,
    },
  });
  map.addLayer({
    id: 'route', type: 'line', source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': opts.dark ? '#ffd166' : COLORS.accent, 'line-width': 3, 'line-dasharray': [2, 1.5] },
  });
  map.addLayer({
    id: 'incidents', type: 'circle', source: 'incidents',
    paint: { 'circle-radius': 7, 'circle-color': COLORS.incident, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
  });
  map.addLayer({
    id: 'user-spots', type: 'circle', source: 'user-spots',
    paint: {
      'circle-radius': ['match', ['get', 'action'], 'visit', 18, 12],
      'circle-color': ['match', ['get', 'action'], 'visit', COLORS.visit, COLORS.avoid],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  });
  map.addLayer({
    id: 'user-spot-labels', type: 'symbol', source: 'user-spots',
    filter: ['==', ['get', 'action'], 'avoid'],
    layout: { 'text-field': '×', 'text-size': 16, 'text-allow-overlap': true },
    paint: { 'text-color': '#ffffff' },
  });
  map.addLayer({
    id: 'spot-hits', type: 'circle', source: 'spot-hits',
    paint: { 'circle-radius': 17, 'circle-color': COLORS.incident, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1 },
  });
  map.addLayer({
    id: 'spots', type: 'circle', source: 'spots',
    paint: { 'circle-radius': 12, 'circle-color': opts.dark ? '#ffb020' : COLORS.accent, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
  });
  map.addLayer({
    id: 'spot-labels', type: 'symbol', source: 'spots',
    layout: { 'text-field': ['to-string', ['get', 'no']], 'text-size': 12, 'text-allow-overlap': true },
    paint: { 'text-color': opts.dark ? '#1f2933' : '#ffffff' },
  });
}

export interface PatrolData {
  history: unknown;
  columns: unknown;
  route: unknown;
  spots: unknown;
  /** 被害のあった巡回先。番号の丸の下に赤い輪として出す */
  spotHits: unknown;
  incidents: unknown;
  /** 利用者が登録したスポット（避ける・必ず回る） */
  userSpots: unknown;
  /** 強調する町丁目（実績の多い順） */
  highlight: unknown;
}

export function pushPatrolData(map: MachMap, data: PatrolData): void {
  map.getSource('history')?.setData(data.history);
  map.getSource('columns')?.setData(data.columns);
  map.getSource('route')?.setData(data.route);
  map.getSource('spots')?.setData(data.spots);
  map.getSource('spot-hits')?.setData(data.spotHits);
  map.getSource('incidents')?.setData(data.incidents);
  map.getSource('user-spots')?.setData(data.userSpots);
  map.getSource('highlight')?.setData(data.highlight);
}
