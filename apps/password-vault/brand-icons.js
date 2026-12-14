/**
 * PW Vault — Libreria offline di loghi SVG vettoriali per servizi popolari + processore loghi custom.
 *
 * Zero dipendenze esterne, zero chiamate di rete, zero innerHTML (100% CSP-safe).
 * Compatibile anche in ambiente Node.js (non usa `document` al top-level).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function makeMonogramDrawer(text, fontSize = 16) {
  return (svg) => {
    const t = svgEl('text', {
      x: '16',
      y: String(16 + fontSize * 0.35),
      'text-anchor': 'middle',
      fill: 'currentColor',
      'font-family': '-apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif',
      'font-weight': '800',
      'font-size': String(fontSize),
    });
    t.textContent = text;
    svg.appendChild(t);
  };
}

export const BRAND_ICONS = [
  // ===== MAIL & CLOUD (12) =====
  {
    key: 'gmail',
    name: 'Gmail',
    group: 'Mail & Cloud',
    keywords: ['gmail', 'google mail'],
    bg: '#ffffff',
    fg: '#ea4335',
    render: (svg) => {
      svg.append(
        svgEl('rect', { x: '4', y: '7', width: '24', height: '18', rx: '3', fill: 'none', stroke: '#ea4335', 'stroke-width': '2.2' }),
        svgEl('path', { d: 'M5 8.5L16 17L27 8.5', fill: 'none', stroke: '#ea4335', 'stroke-width': '2.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        svgEl('path', { d: 'M5 23V9l11 8 11-8v14', fill: 'none', stroke: '#4285f4', 'stroke-width': '1.6', 'stroke-linecap': 'round' })
      );
    },
  },
  {
    key: 'outlook',
    name: 'Outlook',
    group: 'Mail & Cloud',
    keywords: ['outlook', 'hotmail', 'live.com', 'live.it'],
    bg: '#0078d4',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('rect', { x: '5', y: '8', width: '22', height: '16', rx: '2.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2' }),
        svgEl('path', { d: 'M5.5 9.5L16 17l10.5-7.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round' }),
        svgEl('circle', { cx: '11.5', cy: '19.5', r: '2.6', fill: '#0078d4', stroke: 'currentColor', 'stroke-width': '1.8' })
      );
    },
  },
  {
    key: 'icloud',
    name: 'iCloud',
    group: 'Mail & Cloud',
    keywords: ['icloud', 'me.com'],
    bg: '#0ea5e9',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', {
          d: 'M10.5 23h11.5a4.5 4.5 0 0 0 .8-8.9A6 6 0 0 0 11.2 12a4.5 4.5 0 0 0-.7 11z',
          fill: 'currentColor',
        })
      );
    },
  },
  {
    key: 'proton',
    name: 'Proton',
    group: 'Mail & Cloud',
    keywords: ['proton', 'protonmail', 'protonvpn'],
    bg: '#6d4aff',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', { d: 'M6 9.5A2.5 2.5 0 0 1 8.5 7h15A2.5 2.5 0 0 1 26 9.5v13a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 6 22.5z', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2' }),
        svgEl('path', { d: 'M7 10l9 7 9-7', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
      );
    },
  },
  {
    key: 'yahoo',
    name: 'Yahoo Mail',
    group: 'Mail & Cloud',
    keywords: ['yahoo', 'ymail'],
    bg: '#6001d2',
    fg: '#ffffff',
    render: makeMonogramDrawer('Y!', 16),
  },
  {
    key: 'libero',
    name: 'Libero Mail',
    group: 'Mail & Cloud',
    keywords: ['libero', 'inwind'],
    bg: '#16a34a',
    fg: '#ffffff',
    render: makeMonogramDrawer('L', 17),
  },
  {
    key: 'aruba',
    name: 'Aruba',
    group: 'Mail & Cloud',
    keywords: ['aruba', 'pec'],
    bg: '#dc2626',
    fg: '#ffffff',
    render: makeMonogramDrawer('A', 17),
  },
  {
    key: 'dropbox',
    name: 'Dropbox',
    group: 'Mail & Cloud',
    keywords: ['dropbox'],
    bg: '#0061ff',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', { d: 'M11 7l5 3.5-5 3.5-5-3.5zM21 7l5 3.5-5 3.5-5-3.5zM6 17.5l5-3.5 5 3.5-5 3.5zM16 17.5l5-3.5 5 3.5-5 3.5zM11 22l5-3.3 5 3.3-5 3.3z', fill: 'currentColor' })
      );
    },
  },
  {
    key: 'gdrive',
    name: 'Google Drive',
    group: 'Mail & Cloud',
    keywords: ['drive', 'google drive', 'gdrive'],
    bg: '#ffffff',
    fg: '#1a73e8',
    render: (svg) => {
      svg.append(
        svgEl('path', { d: 'M13.5 6h5l7.5 13h-5z', fill: '#fbbc05' }),
        svgEl('path', { d: 'M6 19l5 5h15l-5-5z', fill: '#4285f4' }),
        svgEl('path', { d: 'M13.5 6L6 19l2.5 4.5L16 10.5z', fill: '#34a853' })
      );
    },
  },
  {
    key: 'onedrive',
    name: 'OneDrive',
    group: 'Mail & Cloud',
    keywords: ['onedrive'],
    bg: '#0364b8',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', {
          d: 'M11 22.5h11.5a4 4 0 0 0 .6-7.9A5.5 5.5 0 0 0 12.2 13a4.2 4.2 0 0 0-1.2 9.5z',
          fill: 'currentColor',
        })
      );
    },
  },
  {
    key: 'synology',
    name: 'Synology',
    group: 'Mail & Cloud',
    keywords: ['synology', 'nas', 'quickconnect', 'dsm'],
    bg: '#0068b7',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('rect', { x: '6', y: '8', width: '20', height: '7', rx: '2', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }),
        svgEl('rect', { x: '6', y: '17', width: '20', height: '7', rx: '2', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }),
        svgEl('circle', { cx: '10', cy: '11.5', r: '1.3', fill: 'currentColor' }),
        svgEl('circle', { cx: '10', cy: '20.5', r: '1.3', fill: 'currentColor' })
      );
    },
  },
  {
    key: 'mega',
    name: 'MEGA',
    group: 'Mail & Cloud',
    keywords: ['mega', 'mega.nz'],
    bg: '#d9272e',
    fg: '#ffffff',
    render: makeMonogramDrawer('M', 16),
  },

  // ===== GAMING (13) =====
  {
    key: 'steam',
    name: 'Steam',
    group: 'Gaming',
    keywords: ['steam', 'valve'],
    bg: '#1b2838',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('circle', { cx: '19.5', cy: '11.5', r: '4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.3' }),
        svgEl('circle', { cx: '19.5', cy: '11.5', r: '1.7', fill: 'currentColor' }),
        svgEl('circle', { cx: '10.5', cy: '21.5', r: '3.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.3' }),
        svgEl('path', { d: 'M12.8 19.2l4.4-4.4', stroke: 'currentColor', 'stroke-width': '2.8', 'stroke-linecap': 'round' })
      );
    },
  },
  {
    key: 'playstation',
    name: 'PlayStation',
    group: 'Gaming',
    keywords: ['playstation', 'psn', 'ps5', 'ps4', 'sony'],
    bg: '#003791',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', { d: 'M16 5.5l4.2 7H11.8z', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linejoin': 'round' }),
        svgEl('circle', { cx: '23', cy: '20', r: '3.4', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }),
        svgEl('path', { d: 'M6.5 17.5l5 5M11.5 17.5l-5 5', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round' })
      );
    },
  },
  {
    key: 'xbox',
    name: 'Xbox',
    group: 'Gaming',
    keywords: ['xbox', 'game pass', 'gamepass'],
    bg: '#107c10',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('circle', { cx: '16', cy: '16', r: '10.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2' }),
        svgEl('path', { d: 'M9 9.5C13 13 19 19 23 22.5M23 9.5C19 13 13 19 9 22.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.3', 'stroke-linecap': 'round' })
      );
    },
  },
  {
    key: 'nintendo',
    name: 'Nintendo',
    group: 'Gaming',
    keywords: ['nintendo', 'switch', 'eshop'],
    bg: '#e60012',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('rect', { x: '6', y: '7', width: '8', height: '18', rx: '3.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2' }),
        svgEl('rect', { x: '18', y: '7', width: '8', height: '18', rx: '3.5', fill: 'currentColor' }),
        svgEl('circle', { cx: '10', cy: '12', r: '1.5', fill: 'currentColor' }),
        svgEl('circle', { cx: '22', cy: '18', r: '1.6', fill: '#e60012' })
      );
    },
  },
  {
    key: 'epic',
    name: 'Epic Games',
    group: 'Gaming',
    keywords: ['epic', 'epic games', 'fortnite'],
    bg: '#2f2d2e',
    fg: '#ffffff',
    render: makeMonogramDrawer('E', 17),
  },
  {
    key: 'battlenet',
    name: 'Battle.net',
    group: 'Gaming',
    keywords: ['battle.net', 'battlenet', 'blizzard', 'overwatch', 'warcraft', 'diablo'],
    bg: '#009ae4',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('ellipse', { cx: '16', cy: '16', rx: '10.5', ry: '4.5', transform: 'rotate(30 16 16)', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }),
        svgEl('ellipse', { cx: '16', cy: '16', rx: '10.5', ry: '4.5', transform: 'rotate(-30 16 16)', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }),
        svgEl('circle', { cx: '16', cy: '16', r: '2.2', fill: 'currentColor' })
      );
    },
  },
  {
    key: 'riot',
    name: 'Riot Games',
    group: 'Gaming',
    keywords: ['riot', 'league of legends', 'valorant', 'lol'],
    bg: '#d32936',
    fg: '#ffffff',
    render: makeMonogramDrawer('R', 17),
  },
  {
    key: 'ea',
    name: 'EA',
    group: 'Gaming',
    keywords: ['ea', 'electronic arts', 'origin', 'fc25', 'fc26', 'fifa'],
    bg: '#ff4747',
    fg: '#ffffff',
    render: makeMonogramDrawer('EA', 14),
  },
  {
    key: 'ubisoft',
    name: 'Ubisoft',
    group: 'Gaming',
    keywords: ['ubisoft', 'uplay'],
    bg: '#0070ff',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', {
          d: 'M16 6a10 10 0 1 0 9.5 13A7 7 0 1 1 16 9.5a4 4 0 1 1-3.5 5.8',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2.3',
          'stroke-linecap': 'round',
        })
      );
    },
  },
  {
    key: 'rockstar',
    name: 'Rockstar',
    group: 'Gaming',
    keywords: ['rockstar', 'gta', 'social club'],
    bg: '#fcaf17',
    fg: '#111111',
    render: makeMonogramDrawer('R★', 13),
  },
  {
    key: 'twitch',
    name: 'Twitch',
    group: 'Gaming',
    keywords: ['twitch'],
    bg: '#9146ff',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', { d: 'M7 6h19v13l-4.5 4.5H16l-3.5 3.5V23.5H7z', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linejoin': 'round' }),
        svgEl('path', { d: 'M14 11v5M19.5 11v5', stroke: 'currentColor', 'stroke-width': '2.4', 'stroke-linecap': 'round' })
      );
    },
  },
  {
    key: 'discord',
    name: 'Discord',
    group: 'Gaming',
    keywords: ['discord'],
    bg: '#5865f2',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('rect', { x: '6', y: '8.5', width: '20', height: '14', rx: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2' }),
        svgEl('circle', { cx: '12.5', cy: '15.5', r: '1.8', fill: 'currentColor' }),
        svgEl('circle', { cx: '19.5', cy: '15.5', r: '1.8', fill: 'currentColor' })
      );
    },
  },
  {
    key: 'roblox',
    name: 'Roblox',
    group: 'Gaming',
    keywords: ['roblox'],
    bg: '#1c1c1e',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('rect', { x: '7.5', y: '7.5', width: '17', height: '17', rx: '2.5', transform: 'rotate(14 16 16)', fill: 'none', stroke: 'currentColor', 'stroke-width': '3.5' })
      );
    },
  },

  // ===== FINANZA & ACQUISTI (13) =====
  {
    key: 'paypal',
    name: 'PayPal',
    group: 'Finanza & Acquisti',
    keywords: ['paypal'],
    bg: '#003087',
    fg: '#ffffff',
    render: makeMonogramDrawer('PP', 14),
  },
  {
    key: 'revolut',
    name: 'Revolut',
    group: 'Finanza & Acquisti',
    keywords: ['revolut'],
    bg: '#191c1f',
    fg: '#ffffff',
    render: makeMonogramDrawer('R', 17),
  },
  {
    key: 'intesa',
    name: 'Intesa Sanpaolo',
    group: 'Finanza & Acquisti',
    keywords: ['intesa', 'sanpaolo', 'isybank'],
    bg: '#007a33',
    fg: '#ffffff',
    render: makeMonogramDrawer('ISP', 11),
  },
  {
    key: 'unicredit',
    name: 'UniCredit',
    group: 'Finanza & Acquisti',
    keywords: ['unicredit', 'buddybank'],
    bg: '#e2001a',
    fg: '#ffffff',
    render: makeMonogramDrawer('UC', 13),
  },
  {
    key: 'poste',
    name: 'Poste Italiane',
    group: 'Finanza & Acquisti',
    keywords: ['poste', 'postepay', 'bancoposta', 'posteid'],
    bg: '#eedc00',
    fg: '#003399',
    render: makeMonogramDrawer('PT', 14),
  },
  {
    key: 'fineco',
    name: 'Fineco',
    group: 'Finanza & Acquisti',
    keywords: ['fineco'],
    bg: '#004990',
    fg: '#ffffff',
    render: makeMonogramDrawer('F', 17),
  },
  {
    key: 'wise',
    name: 'Wise',
    group: 'Finanza & Acquisti',
    keywords: ['wise', 'transferwise'],
    bg: '#9fe870',
    fg: '#163300',
    render: makeMonogramDrawer('W', 16),
  },
  {
    key: 'stripe',
    name: 'Stripe',
    group: 'Finanza & Acquisti',
    keywords: ['stripe'],
    bg: '#635bff',
    fg: '#ffffff',
    render: makeMonogramDrawer('S', 17),
  },
  {
    key: 'amazon',
    name: 'Amazon',
    group: 'Finanza & Acquisti',
    keywords: ['amazon', 'aws'],
    bg: '#232f3e',
    fg: '#ff9900',
    render: (svg) => {
      makeMonogramDrawer('a', 19)(svg);
      svg.append(
        svgEl('path', { d: 'M8 22.5c5 3 11 3 16 0', fill: 'none', stroke: '#ff9900', 'stroke-width': '2.1', 'stroke-linecap': 'round' })
      );
    },
  },
  {
    key: 'ebay',
    name: 'eBay',
    group: 'Finanza & Acquisti',
    keywords: ['ebay'],
    bg: '#ffffff',
    fg: '#e53238',
    render: makeMonogramDrawer('eBay', 10),
  },
  {
    key: 'aliexpress',
    name: 'AliExpress',
    group: 'Finanza & Acquisti',
    keywords: ['aliexpress', 'alibaba'],
    bg: '#ff4747',
    fg: '#ffffff',
    render: makeMonogramDrawer('Ali', 12),
  },
  {
    key: 'subito',
    name: 'Subito',
    group: 'Finanza & Acquisti',
    keywords: ['subito'],
    bg: '#f23c3c',
    fg: '#ffffff',
    render: makeMonogramDrawer('Su', 13),
  },
  {
    key: 'vinted',
    name: 'Vinted',
    group: 'Finanza & Acquisti',
    keywords: ['vinted'],
    bg: '#09b1ba',
    fg: '#ffffff',
    render: makeMonogramDrawer('V', 17),
  },

  // ===== TECH, SOCIAL & STREAMING (19) =====
  {
    key: 'apple',
    name: 'Apple',
    group: 'Tech, Social & Streaming',
    keywords: ['apple', 'apple id', 'app store', 'itunes'],
    bg: '#1c1c1e',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', { d: 'M16.5 9.2c.2-1.8 1.5-3.2 3.2-3.5-.2 1.8-1.5 3.3-3.2 3.5z', fill: 'currentColor' }),
        svgEl('path', {
          d: 'M16 10.8c2.4 0 3.3-1 5-1 1.9 0 3.3 1.1 4.1 2.4-3.2 1.8-2.7 6.4.6 7.7-.6 1.8-2.2 4.6-4.2 4.6-1.3 0-1.9-.8-3.4-.8-1.5 0-2.2.8-3.4.8-2.1 0-4.2-3.4-4.2-7.1 0-4.2 2.7-6.6 5.5-6.6z',
          fill: 'currentColor',
        })
      );
    },
  },
  {
    key: 'google',
    name: 'Google',
    group: 'Tech, Social & Streaming',
    keywords: ['google'],
    bg: '#ffffff',
    fg: '#4285f4',
    render: (svg) => {
      svg.append(
        svgEl('path', {
          d: 'M24.5 16.3c0-.7-.1-1.3-.2-1.9H16v3.7h4.8a4.1 4.1 0 0 1-1.8 2.7v2.3h2.9c1.7-1.6 2.6-3.9 2.6-6.8z',
          fill: '#4285f4',
        }),
        svgEl('path', {
          d: 'M16 25c2.4 0 4.5-.8 6-2.2l-2.9-2.3c-.8.6-1.9.9-3.1.9-2.4 0-4.4-1.6-5.1-3.8H7.9v2.3A9 9 0 0 0 16 25z',
          fill: '#34a853',
        }),
        svgEl('path', {
          d: 'M10.9 17.6a5.4 5.4 0 0 1 0-3.2v-2.3H7.9a9 9 0 0 0 0 7.8z',
          fill: '#fbbc05',
        }),
        svgEl('path', {
          d: 'M16 10.6c1.3 0 2.5.5 3.4 1.3l2.6-2.6A9 9 0 0 0 7.9 12.1l3 2.3c.7-2.2 2.7-3.8 5.1-3.8z',
          fill: '#ea4335',
        })
      );
    },
  },
  {
    key: 'microsoft',
    name: 'Microsoft',
    group: 'Tech, Social & Streaming',
    keywords: ['microsoft', 'office', '365', 'azure'],
    bg: '#ffffff',
    fg: '#2f2f2f',
    render: (svg) => {
      svg.append(
        svgEl('rect', { x: '6', y: '6', width: '9', height: '9', rx: '1', fill: '#f25022' }),
        svgEl('rect', { x: '17', y: '6', width: '9', height: '9', rx: '1', fill: '#7fba00' }),
        svgEl('rect', { x: '6', y: '17', width: '9', height: '9', rx: '1', fill: '#00a4ef' }),
        svgEl('rect', { x: '17', y: '17', width: '9', height: '9', rx: '1', fill: '#ffb900' })
      );
    },
  },
  {
    key: 'github',
    name: 'GitHub',
    group: 'Tech, Social & Streaming',
    keywords: ['github', 'git'],
    bg: '#24292e',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', {
          d: 'M16 6.5a9.5 9.5 0 0 0-3 18.5c.5.1.7-.2.7-.5v-1.8c-2.8.6-3.4-1.2-3.4-1.2-.5-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7 3.6 3.6 0 0 1 .1-2.7s.8-.3 2.7 1a9.4 9.4 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1a3.6 3.6 0 0 1 .1 2.7 3.9 3.9 0 0 1 1 2.7c0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9v2.7c0 .3.2.6.7.5A9.5 9.5 0 0 0 16 6.5z',
          fill: 'currentColor',
        })
      );
    },
  },
  {
    key: 'netflix',
    name: 'Netflix',
    group: 'Tech, Social & Streaming',
    keywords: ['netflix'],
    bg: '#141414',
    fg: '#e50914',
    render: makeMonogramDrawer('N', 19),
  },
  {
    key: 'disney',
    name: 'Disney+',
    group: 'Tech, Social & Streaming',
    keywords: ['disney', 'disney+'],
    bg: '#113ccf',
    fg: '#ffffff',
    render: makeMonogramDrawer('D+', 14),
  },
  {
    key: 'primevideo',
    name: 'Prime Video',
    group: 'Tech, Social & Streaming',
    keywords: ['prime video', 'primevideo'],
    bg: '#00a8e1',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('polygon', { points: '12,10 23,16 12,22', fill: 'currentColor' })
      );
    },
  },
  {
    key: 'spotify',
    name: 'Spotify',
    group: 'Tech, Social & Streaming',
    keywords: ['spotify'],
    bg: '#1db954',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', { d: 'M8 12.5c5.2-1.5 11.2-1.2 16 1', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.3', 'stroke-linecap': 'round' }),
        svgEl('path', { d: 'M9.5 16.8c4.4-1.2 9.4-.9 13.2.9', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round' }),
        svgEl('path', { d: 'M11 20.8c3.4-.9 7.2-.7 10.2.7', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round' })
      );
    },
  },
  {
    key: 'youtube',
    name: 'YouTube',
    group: 'Tech, Social & Streaming',
    keywords: ['youtube', 'yt'],
    bg: '#ff0000',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('rect', { x: '5', y: '8.5', width: '22', height: '15', rx: '4', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }),
        svgEl('polygon', { points: '13.5,12.2 20.5,16 13.5,19.8', fill: 'currentColor' })
      );
    },
  },
  {
    key: 'instagram',
    name: 'Instagram',
    group: 'Tech, Social & Streaming',
    keywords: ['instagram', 'ig'],
    bg: '#e1306c',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('rect', { x: '6.5', y: '6.5', width: '19', height: '19', rx: '5.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2' }),
        svgEl('circle', { cx: '16', cy: '16', r: '4.3', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2' }),
        svgEl('circle', { cx: '21.5', cy: '10.5', r: '1.2', fill: 'currentColor' })
      );
    },
  },
  {
    key: 'facebook',
    name: 'Facebook',
    group: 'Tech, Social & Streaming',
    keywords: ['facebook', 'meta', 'fb'],
    bg: '#1877f2',
    fg: '#ffffff',
    render: makeMonogramDrawer('f', 20),
  },
  {
    key: 'x',
    name: 'X / Twitter',
    group: 'Tech, Social & Streaming',
    keywords: ['twitter', 'x.com'],
    bg: '#0f1419',
    fg: '#ffffff',
    render: makeMonogramDrawer('𝕏', 17),
  },
  {
    key: 'tiktok',
    name: 'TikTok',
    group: 'Tech, Social & Streaming',
    keywords: ['tiktok'],
    bg: '#010101',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', {
          d: 'M18 7v11.5a4 4 0 1 1-3-3.9M18 10.5c1.5 1.8 3.5 2.5 5.5 2.5',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2.5',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      );
    },
  },
  {
    key: 'linkedin',
    name: 'LinkedIn',
    group: 'Tech, Social & Streaming',
    keywords: ['linkedin'],
    bg: '#0a66c2',
    fg: '#ffffff',
    render: makeMonogramDrawer('in', 15),
  },
  {
    key: 'telegram',
    name: 'Telegram',
    group: 'Tech, Social & Streaming',
    keywords: ['telegram'],
    bg: '#229ed9',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', {
          d: 'M24.5 7.5L6.5 14.8l5.2 1.9 2 6.3 3.2-3.3 4.8 3.6z',
          fill: 'currentColor',
          'stroke-linejoin': 'round',
        })
      );
    },
  },
  {
    key: 'whatsapp',
    name: 'WhatsApp',
    group: 'Tech, Social & Streaming',
    keywords: ['whatsapp'],
    bg: '#25d366',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', {
          d: 'M16 6.5a9.5 9.5 0 0 0-8.2 14.2L6.5 25.5l4.9-1.3A9.5 9.5 0 1 0 16 6.5z',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2.2',
          'stroke-linejoin': 'round',
        }),
        svgEl('path', {
          d: 'M12.5 12.5c.8 2.5 2.8 4.5 5.3 5.3',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2.3',
          'stroke-linecap': 'round',
        })
      );
    },
  },
  {
    key: 'chatgpt',
    name: 'ChatGPT',
    group: 'Tech, Social & Streaming',
    keywords: ['chatgpt', 'openai', 'gpt'],
    bg: '#10a37f',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('circle', { cx: '16', cy: '16', r: '7.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }),
        svgEl('path', { d: 'M16 7.5v17M8.6 11.8l14.8 8.4M23.4 11.8l-14.8 8.4', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' })
      );
    },
  },
  {
    key: 'spid',
    name: 'SPID / CIE',
    group: 'Tech, Social & Streaming',
    keywords: ['spid', 'cie', 'inps', 'agenzia entrate', 'gov'],
    bg: '#0066cc',
    fg: '#ffffff',
    render: makeMonogramDrawer('ID', 14),
  },
  {
    key: 'wifi',
    name: 'Wi-Fi / Router',
    group: 'Tech, Social & Streaming',
    keywords: ['wifi', 'wi-fi', 'router', 'modem', 'tim', 'vodafone', 'fastweb', 'iliad'],
    bg: '#0284c7',
    fg: '#ffffff',
    render: (svg) => {
      svg.append(
        svgEl('path', { d: 'M6.5 13a13.5 13.5 0 0 1 19 0', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.3', 'stroke-linecap': 'round' }),
        svgEl('path', { d: 'M10 16.8a8.5 8.5 0 0 1 12 0', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.3', 'stroke-linecap': 'round' }),
        svgEl('circle', { cx: '16', cy: '21.5', r: '2', fill: 'currentColor' })
      );
    },
  },
];

const BRAND_MAP = new Map(BRAND_ICONS.map((b) => [b.key, b]));

export function getBrandIconByKey(key) {
  if (!key) return null;
  return BRAND_MAP.get(String(key).toLowerCase()) || null;
}

export function suggestBrandIconForTitle(title, url = '') {
  const haystack = `${String(title || '')} ${String(url || '')}`.trim().toLowerCase();
  if (!haystack) return null;

  // Match per parola intera o substring più lunga (es. "google drive" prima di "google")
  const candidates = [];
  for (const brand of BRAND_ICONS) {
    for (const kw of brand.keywords) {
      if (kw.length < 2) continue;
      if (kw.length <= 2) {
        const regex = new RegExp(`(^|[^a-z0-9])${kw}([^a-z0-9]|$)`, 'i');
        if (regex.test(haystack)) {
          candidates.push({ key: brand.key, score: kw.length + 10 });
        }
      } else if (haystack.includes(kw)) {
        candidates.push({ key: brand.key, score: kw.length });
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].key;
}

export function createBrandSvgElement(brand) {
  const svg = svgEl('svg', {
    viewBox: '0 0 32 32',
    'aria-hidden': 'true',
  });
  brand.render(svg);
  return svg;
}

export function renderEntryAvatar(el, { title = '', icon = null } = {}, categoryVisual = null) {
  el.replaceChildren();
  el.style.background = '';
  el.style.color = '';
  el.style.borderColor = '';

  if (icon?.type === 'custom' && typeof icon.dataUrl === 'string' && icon.dataUrl) {
    el.style.background = 'transparent';
    el.style.borderColor = 'transparent';
    const img = document.createElement('img');
    img.className = `avatar-custom-img ${icon.fit === 'cover' ? 'fit-cover' : 'fit-contain'}`;
    img.src = icon.dataUrl;
    img.alt = '';
    el.appendChild(img);
    return;
  }

  if (icon?.type === 'preset') {
    const brand = getBrandIconByKey(icon.key);
    if (brand) {
      el.style.background = brand.bg;
      el.style.color = brand.fg;
      el.style.borderColor = brand.bg === '#ffffff' ? 'var(--border)' : 'transparent';
      el.appendChild(createBrandSvgElement(brand));
      return;
    }
  }

  if (categoryVisual) {
    el.style.background = categoryVisual.bg;
    el.style.color = categoryVisual.color;
    el.style.borderColor = categoryVisual.border;
  }
  el.textContent = (String(title || '')[0] || '?').toUpperCase();
}

function encodeCanvasCompact(canvas) {
  let dataUrl = '';
  try {
    const webp = canvas.toDataURL('image/webp', 0.86);
    if (webp.startsWith('data:image/webp;base64,')) {
      dataUrl = webp;
    }
  } catch {
    // Fallback PNG sotto
  }
  if (!dataUrl) {
    dataUrl = canvas.toDataURL('image/png');
  }
  return dataUrl;
}

/**
 * Ridimensiona in locale un'immagine scelta da Foto/File preservando le proporzioni
 * originali (senza ritaglio), così l'utente può cambiare Adatta / Riempi anche in seguito.
 */
export function processLogoImageFile(file, maxSizeOrLegacyFit = 128, legacySize = 128) {
  const maxDim =
    typeof maxSizeOrLegacyFit === 'number'
      ? maxSizeOrLegacyFit
      : Number(legacySize) || 128;

  return new Promise((resolve, reject) => {
    if (!file || !String(file.type || '').startsWith('image/')) {
      reject(new Error('Seleziona un file immagine valido.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossibile leggere il file immagine.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato immagine non supportato dal browser.'));
      img.onload = () => {
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        const scale = Math.min(1, maxDim / Math.max(iw, ih, 1));
        const targetW = Math.max(1, Math.round(iw * scale));
        const targetH = Math.max(1, Math.round(ih * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas 2D non disponibile.'));
          return;
        }

        ctx.clearRect(0, 0, targetW, targetH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const dataUrl = encodeCanvasCompact(canvas);
        if (dataUrl.length > 78000 && maxDim > 64) {
          // Riduciamo leggermente per garantire sempre dimensioni compatte nel backup JSON
          processLogoImageFile(file, Math.max(64, Math.floor(maxDim * 0.72))).then(resolve, reject);
          return;
        }

        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Rimuove eventuali bordi trasparenti da un vecchio logo `dataUrl`
 * (es. loghi salvati prima della modalità non distruttiva) quando si sceglie "Riempi".
 */
export function trimTransparentBoundsDataUrl(dataUrl) {
  return new Promise((resolve) => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      resolve(dataUrl);
      return;
    }

    const img = new Image();
    img.onerror = () => resolve(dataUrl);
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) {
        resolve(dataUrl);
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }

      ctx.drawImage(img, 0, 0, w, h);
      let imageData;
      try {
        imageData = ctx.getImageData(0, 0, w, h);
      } catch {
        resolve(dataUrl);
        return;
      }

      const data = imageData.data;
      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;

      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if (data[(y * w + x) * 4 + 3] > 10) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (maxX < minX || maxY < minY) {
        resolve(dataUrl);
        return;
      }

      const trimW = maxX - minX + 1;
      const trimH = maxY - minY + 1;
      // Ritaglia solo se c'è effettivamente un margine trasparente visibile (>= 2px su almeno un lato)
      if (minX < 2 && minY < 2 && w - 1 - maxX < 2 && h - 1 - maxY < 2) {
        resolve(dataUrl);
        return;
      }

      const out = document.createElement('canvas');
      out.width = trimW;
      out.height = trimH;
      const outCtx = out.getContext('2d');
      if (!outCtx) {
        resolve(dataUrl);
        return;
      }
      outCtx.drawImage(canvas, minX, minY, trimW, trimH, 0, 0, trimW, trimH);
      const trimmed = encodeCanvasCompact(out);
      resolve(trimmed && trimmed.length <= 78000 ? trimmed : dataUrl);
    };
    img.src = dataUrl;
  });
}
