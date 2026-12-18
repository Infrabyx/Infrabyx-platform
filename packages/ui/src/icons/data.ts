// The lending domain icons (R4, R1-D-494): 24 px grid, 2 px padding, 1.75 px stroke, round caps and
// joins, `currentColor`, drawn to pair with lucide-react's generic icons at the same stroke.
// Generated from the owner's icon set v1.0.0 (the product's design handoff, read read-only on
// 18 Dec 2026, every file's SHA-256 checked against the handoff's SHA256SUMS; the sums are below),
// renamed without the product's prefix. Some glyphs reuse Lucide shapes (the calendar, the arrows):
// Lucide is ISC-licensed, (c) Lucide Contributors 2022, portions (c) Cole Bemis 2013-2022 (Feather,
// MIT); its notice is in this repository's NOTICE file. Do not edit by hand: change the source set and
// regenerate.

export type IconElement = readonly [
  "path" | "rect" | "circle" | "ellipse",
  Readonly<Record<string, string>>,
];

export interface DomainIconData {
  /** The English name: the icon's label when it is not decorative. */
  label: string;
  elements: readonly IconElement[];
  /** SHA-256 of the source file in the owner's set (provenance). */
  sourceSha256: string;
}

export const DOMAIN_ICON_DATA = {
  "bureau-file": {
    label: "Bureau file",
    elements: [
      ["path", { d: "M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5Z" }],
      ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4" }],
      ["path", { d: "M9 18v-2" }],
      ["path", { d: "M12 18v-4" }],
      ["path", { d: "M15 18v-6" }],
    ],
    sourceSha256: "ee10400d1586cab33c0962d3fbc6c2a78f213064addef000ce2a96c0523f4b61",
  },
  "business-date": {
    label: "Business date",
    elements: [
      ["path", { d: "M8 2v4M16 2v4" }],
      ["rect", { x: "3", y: "4", width: "18", height: "18", rx: "2" }],
      ["path", { d: "M3 10h18" }],
      ["rect", { x: "8", y: "13.5", width: "4.5", height: "4.5" }],
    ],
    sourceSha256: "55147d4c2c20f2282d66a507c4efc36d29ee597b45f84abd219250dc0dbf5b63",
  },
  "cic-upload": {
    label: "CIC upload",
    elements: [
      ["path", { d: "M12 11V2" }],
      ["path", { d: "m8.5 5.5 3.5-3.5 3.5 3.5" }],
      ["ellipse", { cx: "12", cy: "15", rx: "8", ry: "2.75" }],
      ["path", { d: "M4 15v4c0 1.5 3.6 2.75 8 2.75s8-1.25 8-2.75v-4" }],
    ],
    sourceSha256: "86fdb682d0068893be771a82b3f6f5d327fb5064201ea9c802de3b5a4f26297c",
  },
  "co-lending-split": {
    label: "Co-lending split",
    elements: [
      ["path", { d: "M2 12h6" }],
      ["path", { d: "M8 12c4 0 3-6 7-6h7" }],
      ["path", { d: "M8 12c4 0 3 6 7 6h7" }],
      ["path", { d: "M19 3l3 3-3 3" }],
      ["path", { d: "m19 15 3 3-3 3" }],
    ],
    sourceSha256: "5a047fdaf9eb5971b97bf317ba82a06d2b3258130cd299e9323dd2d6be6ee131",
  },
  "cob-run": {
    label: "Close of business run",
    elements: [
      ["path", { d: "M21 12a9 9 0 1 1-9-9" }],
      ["path", { d: "M16 3h5v5" }],
      ["path", { d: "M10 8.5v7l5.5-3.5Z" }],
    ],
    sourceSha256: "a4bbe26dc5fc32c65c0f867ef11d241f6cf47106c2184666cd827134dd9f0d3b",
  },
  disbursement: {
    label: "Disbursement",
    elements: [
      ["path", { d: "M13 7V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-1" }],
      ["path", { d: "M9 12h12" }],
      ["path", { d: "m17 8 4 4-4 4" }],
    ],
    sourceSha256: "5c9c65a5e65971c5db743bb7d821502f81c9065339a6745346fe0c6931d8ffd5",
  },
  dpd: {
    label: "Days past due",
    elements: [
      ["path", { d: "M8 2v4M16 2v4" }],
      ["rect", { x: "3", y: "4", width: "18", height: "18", rx: "2" }],
      ["path", { d: "M3 10h18" }],
      ["path", { d: "M12 13v3" }],
      ["path", { d: "M12 18.5h.01" }],
    ],
    sourceSha256: "26ae287a268a91c1ce49f0fd50de60f458d6deb79d219e27a0502534bd6d4a73",
  },
  emi: {
    label: "EMI",
    elements: [
      ["path", { d: "M8 2v4M16 2v4" }],
      ["rect", { x: "3", y: "4", width: "18", height: "18", rx: "2" }],
      ["path", { d: "M3 10h18" }],
      ["path", { d: "M8.5 14h7" }],
      ["path", { d: "M8.5 17.5h7" }],
    ],
    sourceSha256: "01c852a52cfc352d9b2e68959b2acf8c864e8e67e1bdfbbbb5938b8c2deb5826",
  },
  "field-visit": {
    label: "Field visit",
    elements: [
      ["path", { d: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Z" }],
      ["path", { d: "m9 10 2 2 4-4.5" }],
    ],
    sourceSha256: "dce6acf76b43f5ad55b11053e3a11c9fb29dbc20269221e02d3635c6b91d5d40",
  },
  icaap: {
    label: "ICAAP",
    elements: [
      ["path", { d: "M4 17a8 8 0 0 1 16 0" }],
      ["path", { d: "m12 17 4.5-5.5" }],
      ["path", { d: "M2 21h20" }],
      ["path", { d: "M12 5v2" }],
      ["path", { d: "m5.6 8.6 1.4 1.4" }],
      ["path", { d: "m18.4 8.6-1.4 1.4" }],
    ],
    sourceSha256: "a791ee7b377077df9a0f7920728f50497dedc760848debfc000cf73397caa7aa",
  },
  kfs: {
    label: "Key Facts Statement",
    elements: [
      ["path", { d: "M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5Z" }],
      ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4" }],
      ["circle", { cx: "10", cy: "16", r: "2" }],
      ["path", { d: "m11.5 14.5 3.5-3.5" }],
      ["path", { d: "m13.5 12.5 1.5 1.5" }],
    ],
    sourceSha256: "f51eef3966ccfd1b8fefe5f97a5a35f8ccbc010779ae939a41bde38c4e3308f1",
  },
  "maker-checker": {
    label: "Maker-checker",
    elements: [
      ["circle", { cx: "8", cy: "8", r: "5.5" }],
      ["path", { d: "M5.75 8h4.5" }],
      ["path", { d: "M13 11.3a5.5 5.5 0 1 1-1.7 1.7" }],
      ["path", { d: "m13.75 16 1.75 1.75 2.75-3.25" }],
    ],
    sourceSha256: "63b4177a84a81104c05db1d950d5468515d56b6f82413c896475400f0b1ded51",
  },
  mandate: {
    label: "Mandate (NACH / UPI AutoPay)",
    elements: [
      ["path", { d: "m17 2 4 4-4 4" }],
      ["path", { d: "M3 11v-1a4 4 0 0 1 4-4h14" }],
      ["path", { d: "m7 22-4-4 4-4" }],
      ["path", { d: "M21 13v1a4 4 0 0 1-4 4H3" }],
      ["path", { d: "m10 12 1.5 1.5 2.75-3" }],
    ],
    sourceSha256: "abd13db032b0c736aaa92754afb88bc11157cc452da84c2795f76b23e747c88b",
  },
  "npa-bucket": {
    label: "NPA bucket",
    elements: [
      ["path", { d: "M5 8h14l-1.5 12h-11Z" }],
      ["path", { d: "M3 8h18" }],
      ["path", { d: "M12 11.5v3.5" }],
      ["path", { d: "M12 17.5h.01" }],
    ],
    sourceSha256: "b910a73faa4bb3abdb46fa5f444fda03753feb42f68c3968b022416da12b5f6c",
  },
  "offline-sync": {
    label: "Offline sync",
    elements: [
      ["path", { d: "M3 12a9 9 0 0 1 15-6.7L21 8" }],
      ["path", { d: "M21 3v5h-5" }],
      ["path", { d: "M21 12a9 9 0 0 1-15 6.7L3 16" }],
      ["path", { d: "M3 21v-5h5" }],
      ["path", { d: "m9.5 9.5 5 5" }],
    ],
    sourceSha256: "0ba56e545f70a8c119dd41a68c1060c3a70515f3567635e614bb7b47cf95cf81",
  },
  receipt: {
    label: "Receipt",
    elements: [
      [
        "path",
        {
          d: "M5 2.5v19l2.5-1.5 2.25 1.5L12 20l2.25 1.5L16.5 20l2.5 1.5v-19l-2.5 1.5-2.25-1.5L12 4 9.75 2.5 7.5 4Z",
        },
      ],
      ["path", { d: "M9 9h6" }],
      ["path", { d: "M9 13h6" }],
    ],
    sourceSha256: "76b3a87e5b71ff5fd49112721d75bf85f27d387bd13081a01518c7b910c75519",
  },
  "recovery-notice": {
    label: "Recovery notice",
    elements: [
      ["rect", { x: "3", y: "9", width: "18", height: "12", rx: "2" }],
      ["path", { d: "m3 11.5 9 5 9-5" }],
      ["path", { d: "M12 2v2.5" }],
      ["path", { d: "M12 6.5h.01" }],
    ],
    sourceSha256: "368e50bc220a51debe89eed6bad1b23fdddb7e61b25b4cdc49d15b81a1d346a8",
  },
  "return-filed": {
    label: "Return filed",
    elements: [
      ["path", { d: "M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5" }],
      ["path", { d: "M3 14h5l1.5 2.5h5L16 14h5" }],
      ["path", { d: "m8 7 3 3 5-6" }],
    ],
    sourceSha256: "caeff2caa11e68fb138c6a53d62795e78107a2b36f14d77697693303e9c47142",
  },
  sanction: {
    label: "Sanction",
    elements: [
      ["path", { d: "M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5Z" }],
      ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4" }],
      ["path", { d: "m8.5 15 2.5 2.5 4.5-5" }],
    ],
    sourceSha256: "fff825dcacc53c232b821f824d17c3ec84be44447f01ab31c0bc2e7c3612e2b7",
  },
  "sma-1": {
    label: "SMA-1",
    elements: [
      ["circle", { cx: "12", cy: "12", r: "9" }],
      ["path", { d: "M10.5 9.5 12.25 8v8" }],
      ["path", { d: "M10.25 16h4" }],
    ],
    sourceSha256: "d7b042a6141e15a539c7fc5e250262e09c03950fd493d11950192f96f4574d49",
  },
  "sma-2": {
    label: "SMA-2",
    elements: [
      ["circle", { cx: "12", cy: "12", r: "9" }],
      ["path", { d: "M9.75 10.25a2.25 2.25 0 1 1 3.95 1.5L9.75 16h4.5" }],
    ],
    sourceSha256: "bf211f8f14d817b4abfe71738795846e2675b64c3bae10e1e477267f2f07c45d",
  },
  "stress-test": {
    label: "Stress test",
    elements: [
      ["path", { d: "M2 14h4l3-8 4 14 3-9h6" }],
      ["path", { d: "M2 3h20", strokeDasharray: "2 3.5" }],
    ],
    sourceSha256: "23735128b400d11392407e35f07d5366c50881504d61c4a5fd9736d2c1f230ac",
  },
  "write-off": {
    label: "Write-off",
    elements: [
      ["path", { d: "M3 6h18" }],
      ["path", { d: "M3 12h10" }],
      ["path", { d: "M3 18h7" }],
      ["path", { d: "m15 15 6 6" }],
      ["path", { d: "m21 15-6 6" }],
    ],
    sourceSha256: "949db4c74d7b4f8117cb216dc8e9133d723cdf5d5b9c0f728cb63f97d6388676",
  },
} as const satisfies Record<string, DomainIconData>;
