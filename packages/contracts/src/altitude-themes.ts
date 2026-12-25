// Four vertical stops from Yasir's Altitude series. Interface colors are tuned for each appearance.
export const ALTITUDE_THEMES = [
  {
    id: 'sunrise', label: 'Sunrise',
    stops: ['#fee2ce', '#fdd2c7', '#fca3a4', '#e78da5'], ink: '#101c33',
    light: { canvas: '#fffaf5', sidebar: '#ffe2d4', accent: '#a53659', info: '#9a492b', placeholder: '#68605b' },
    dark: {
      canvas: '#1e1419', sidebar: '#47242d', accent: '#fca3a4', info: '#fee2ce',
      surface: '#4b343a', border: '#856e73', secondaryText: '#d8d1d2', placeholder: '#b5a6aa',
    },
  },
  {
    id: 'cloud-line', label: 'Cloud Line',
    stops: ['#b7e3fb', '#abe0fd', '#b7cafa', '#e4c3ea'], ink: '#101c33',
    light: { canvas: '#fbfaff', sidebar: '#ece8fd', accent: '#73519a', info: '#336699', placeholder: '#646269' },
    dark: {
      canvas: '#151621', sidebar: '#2c2c45', accent: '#e4c3ea', info: '#abe0fd',
      surface: '#393949', border: '#737383', secondaryText: '#d2d2d7', placeholder: '#a9a9b3',
    },
  },
  {
    id: 'cruising', label: 'Cruising',
    stops: ['#64c5fc', '#59befd', '#4b9ef4', '#3a86eb'], ink: '#101c33',
    light: { canvas: '#f7fcff', sidebar: '#d4f0fd', accent: '#0962b6', info: '#036a88', placeholder: '#5d6569' },
    dark: {
      canvas: '#081822', sidebar: '#093245', accent: '#64c5fc', info: '#92dffb',
      surface: '#223e4a', border: '#5c7884', secondaryText: '#cbd4d8', placeholder: '#9cadb4',
    },
  },
  {
    id: 'stratosphere', label: 'Stratosphere',
    stops: ['#6f96f0', '#628dec', '#626ace', '#4854b7'], ink: '#ffffff',
    light: { canvas: '#f8f9ff', sidebar: '#dae2ff', accent: '#4450af', info: '#3256a5', placeholder: '#5c5e67' },
    dark: {
      canvas: '#13152b', sidebar: '#272b54', accent: '#a8afff', info: '#90b6ff',
      surface: '#363854', border: '#70728d', secondaryText: '#d1d2da', placeholder: '#a7a9b9',
    },
  },
  {
    id: 'karman-line', label: 'Kármán Line',
    stops: ['#21569e', '#174a8d', '#123e82', '#0d306f'], ink: '#ffffff',
    light: { canvas: '#f7fbfd', sidebar: '#d7e8f1', accent: '#21569d', info: '#0d306e', placeholder: '#5c6063' },
    dark: {
      canvas: '#0a1520', sidebar: '#143041', accent: '#80b6fc', info: '#b0d9ff',
      surface: '#283b46', border: '#627580', secondaryText: '#cad1d4', placeholder: '#9ea9b0',
    },
  },
  {
    id: 'low-orbit', label: 'Low Orbit',
    stops: ['#1c458e', '#113b7d', '#102c6a', '#0e235e'], ink: '#ffffff',
    light: { canvas: '#f5f9ff', sidebar: '#d3e2ff', accent: '#1c458d', info: '#102c69', placeholder: '#595e66' },
    dark: {
      canvas: '#09122a', sidebar: '#102a5b', accent: '#90abff', info: '#aecbff',
      surface: '#263858', border: '#617292', secondaryText: '#c9cfda', placeholder: '#9da7bb',
    },
  },
  {
    id: 'pleiades', label: 'Pleiades',
    stops: ['#443784', '#322b71', '#252266', '#1c1b5a'], ink: '#ffffff',
    light: { canvas: '#faf8ff', sidebar: '#e6dbff', accent: '#443783', info: '#252265', placeholder: '#5f5b66' },
    dark: {
      canvas: '#17102c', sidebar: '#32235d', accent: '#b6a2ff', info: '#a4aafa',
      surface: '#3d3359', border: '#776d93', secondaryText: '#d2cfdb', placeholder: '#aba5bc',
    },
  },
  {
    id: 'orion-nebula', label: 'Orion Nebula',
    stops: ['#5c3976', '#4e2f6a', '#2a1e56', '#1d164d'], ink: '#ffffff',
    light: { canvas: '#fff9fd', sidebar: '#f6ddf1', accent: '#5c3975', info: '#402e82', placeholder: '#655d63' },
    dark: {
      canvas: '#1e1024', sidebar: '#431f4a', accent: '#d7a3ec', info: '#b6a4ff',
      surface: '#49314d', border: '#836b87', secondaryText: '#d6cfd8', placeholder: '#b3a4b5',
    },
  },
  {
    id: 'andromeda', label: 'Andromeda',
    stops: ['#283167', '#19234f', '#0a1845', '#061242'], ink: '#ffffff',
    light: { canvas: '#f8f8fc', sidebar: '#dfe0ef', accent: '#283166', info: '#19234e', placeholder: '#5d5d62' },
    dark: {
      canvas: '#0d0e1d', sidebar: '#25274c', accent: '#9aacf3', info: '#c4ceff',
      surface: '#33344d', border: '#6c6e86', secondaryText: '#cbccd4', placeholder: '#a3a3b3',
    },
  },
  {
    id: 'edge-of-light', label: 'Edge of Light',
    stops: ['#0d1d46', '#051333', '#02102f', '#000b29'], ink: '#ffffff',
    light: { canvas: '#f9fbfd', sidebar: '#e4eaf3', accent: '#0d1d45', info: '#344670', placeholder: '#616265' },
    dark: {
      canvas: '#030811', sidebar: '#1a2743', accent: '#c2d7ff', info: '#96b2e8',
      surface: '#2a3345', border: '#646d7f', secondaryText: '#c4c8cf', placeholder: '#9ba1ad',
    },
  },
] as const
