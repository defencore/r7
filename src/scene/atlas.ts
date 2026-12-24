/**
 * Fictional survey of the launch field. One pixel per metre, north at the
 * top. The inset and the perspective ground sample the same landmarks.
 * The launch point is the centre of the raster, not a baked-in symbol.
 */
export type Tree = { x: number; z: number; radius: number }

export function createAtlas(trees: Tree[] = []): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2048
  const c = canvas.getContext('2d')!
  c.lineCap = 'round'
  c.lineJoin = 'round'
  let seed = 721429
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const sample = (list: string[]) => list[Math.floor(random() * list.length)]
  function fill(path: Path2D, color: string) {
    c.fillStyle = color
    c.fill(path)
  }
  function stroke(path: Path2D, color: string, width: number) {
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke(path)
  }
  function dot(x: number, y: number, r: number, color: string) {
    c.fillStyle = color
    c.beginPath()
    c.arc(x, y, r, 0, 2 * Math.PI)
    c.fill()
  }

  // Warp shared corners instead of leaving seams between adjacent fields.
  const crops = ['#e6e8c7', '#e9e5c2', '#e4ebca', '#f1eac7', '#dedfb6', '#cedfb4', '#d7e7b6']
  c.fillStyle = '#ccdcae'
  c.fillRect(0, 0, 2048, 2048)
  c.save()
  c.translate(1024, 1024)
  c.rotate(-0.29)
  const vertices = Array.from({ length: 20 }, (_, j) =>
    Array.from({ length: 15 }, (_, i) => [
      i * 234 + 92 * random() - 1650,
      j * 171 + 68 * random() - 1665,
    ]),
  )
  for (let j = 1; j < vertices.length; j++) {
    for (let i = 1; i < vertices[j].length; i++) {
      const path = new Path2D()
      for (const pt of [
        vertices[j - 1][i - 1],
        vertices[j - 1][i],
        vertices[j][i],
        vertices[j][i - 1],
      ]) {
        path.lineTo(pt[0], pt[1])
      }
      path.closePath()
      fill(path, sample(crops))
      stroke(path, '#b4c99a', 2)
      if (random() < 0.34) {
        c.save()
        c.clip(path)
        c.lineWidth = 1.8
        c.strokeStyle = '#92895018'
        const [x, y] = vertices[j - 1][i - 1]
        c.beginPath()
        for (let n = -120; n < 360; n += 10) {
          c.moveTo(x + n, y - 100)
          c.lineTo(x + n + 25, y + 310)
        }
        c.stroke()
        c.restore()
      }
    }
  }
  c.restore()

  const meadow = new Path2D(
    'M 804 698 Q 940 700 1075 744 T 1306 770 L 1339 1136 Q 1199 1211 1062 1210 T 836 1285 L 726 966 Z',
  )
  fill(meadow, '#c8e0ac')
  stroke(meadow, '#adc891', 3)
  function tree(x: number, y: number, r: number, boundary?: Path2D) {
    if (!boundary || c.isPointInPath(boundary, x, y)) {
      trees.push({ x: x - 1024, z: y - 1024, radius: r })
    }
    dot(x + 1, y + 1.5, r, '#477f5744')
    dot(x, y, r, sample(['#83b47d', '#78ab77', '#8cba82', '#92bb82']))
    dot(x - r * 0.2, y - r * 0.3, r * 0.65, '#daeabd37')
  }
  function wood(d: string, x: number, y: number, w: number, h: number) {
    const p = new Path2D(d)
    fill(p, '#a5cf98')
    stroke(p, '#97c28e', 4)
    c.save()
    c.clip(p)
    for (let v = y; v < y + h; v += 19) {
      for (let u = x; u < x + w; u += 19) {
        if (random() > 0.18) tree(u + random() * 13, v + random() * 13, 3 + random() * 3, p)
      }
    }
    c.restore()
  }
  wood(
    'M-10 -5 H1070 L990 123 Q970 151 905 126 L700 184 L661 307 Q540 320 507 379 T305 445 L188 539 L-10 484Z',
    0,
    0,
    1080,
    550,
  )
  wood(
    'M708 595 Q737 495 874 576 Q950 600 1088 524 L1166 672 L1118 780 Q1092 832 1015 839 L893 814 L818 829Z',
    705,
    485,
    500,
    370,
  )
  wood(
    'M-8 1069 Q59 1015 168 1090 L192 1126 Q296 1164 340 1129 L502 1091 L563 1191 L496 1321 Q434 1376 362 1348 L144 1416 L-8 1380Z',
    0,
    1000,
    580,
    450,
  )
  wood(
    'M1668 324 Q1730 218 1780 235 L1923 170 L2060 225 V638 L1898 652 L1815 585 L1711 603 L1732 490Z',
    1665,
    160,
    400,
    510,
  )
  wood(
    'M1690 1286 Q1726 1233 1828 1230 L1907 1156 L2058 1120 V1968 L1906 1937 Q1721 1934 1760 1721 L1698 1615 L1784 1457Z',
    1680,
    1110,
    390,
    870,
  )
  wood(
    'M578 1776 L747 1601 Q867 1559 932 1617 Q988 1694 1128 1650 L1240 1778 L1198 1862 L1057 1933 L1052 2060 H745 L732 1939Z',
    570,
    1545,
    680,
    520,
  )
  wood('M1095 855 L1200 778 L1338 863 L1280 1020 L1187 1005 L1124 966Z', 1090, 765, 270, 260)

  // Soft, irregular contours around local rises.
  for (const [x, y, w, h, a] of [
    [244, 201, 637, 402, -0.2],
    [1994, 1646, 501, 692, 0.3],
    [827, 1960, 743, 424, -0.3],
    [1884, 415, 286, 424, 0.7],
  ]) {
    c.save()
    c.translate(x, y)
    c.rotate(a)
    for (let r = 0.15; r <= 1.2; r += 0.112) {
      const path = new Path2D()
      for (let i = 0; i <= 120; i++) {
        const t = (i * Math.PI) / 60
        const radius =
          r * (1 + 0.082 * Math.sin(3 * t + r) + 0.056 * Math.cos(5 * t) + 0.029 * Math.sin(8 * t - r))
        path.lineTo(Math.cos(t) * w * radius, Math.sin(t) * h * radius)
      }
      stroke(path, '#85774c39', 1.2)
    }
    c.restore()
  }

  const river = new Path2D(
    'M1500 -60 C1521 119 1297 125 1379 279 S1674 502 1496 646 S1167 689 1296 857 S1499 1087 1328 1225 C1205 1341 1414 1449 1479 1479 S1646 1632 1506 1737 S1264 1921 1403 2105',
  )
  stroke(river, '#b8d9a0', 142)
  stroke(river, '#99c98e', 94)
  stroke(river, '#81b8cd', 61)
  stroke(river, '#99cfe2', 55)
  stroke(river, '#88c5df', 31)
  const stream = new Path2D(
    'M-20 704 C208 817 260 402 521 411 S735 556 850 502 S930 363 1103 417 S1297 568 1552 547',
  )
  stroke(stream, '#9ec78b', 24)
  stroke(stream, '#8cc9e0', 10)
  for (const d of [
    'M1082 804 C1158 736 1190 879 1160 902 S1090 911 1080 868 Q1054 828 1082 804Z',
    'M305 439 C290 330 399 298 492 372 Q531 407 446 451 T305 439Z',
  ]) {
    const p = new Path2D(d)
    fill(p, '#99cfe2')
    stroke(p, '#82b9cb', 2)
  }
  const hedge = (x: number, y: number, u: number, v: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const t = i / count
      tree(x + (u - x) * t + random() * 4, y + (v - y) * t + random() * 4, 3.5 + random() * 3)
    }
  }
  hedge(953, 910, 1077, 944, 17)
  hedge(1119, 1003, 1148, 1092, 9)
  hedge(1166, 1131, 1244, 1108, 9)
  hedge(940, 1124, 865, 1166, 8)
  hedge(588, 902, 746, 853, 19)
  hedge(991, 1372, 1244, 1296, 25)
  hedge(189, 1608, 474, 1535, 33)
  hedge(972, 359, 1225, 277, 25)

  const routes = [
    'M-80 1552 C130 1563 299 1370 497 1390 S747 1278 858 1248 S1001 1242 1120 1190 S1270 1269 1425 1125 C1583 989 1658 1023 1798 959 S1936 763 2110 770',
    'M826 1259 C823 1183 924 1153 924 1045 S796 844 781 738 S719 623 658 517 S631 313 729 254 L916 -20',
    'M910 1236 Q1067 1310 959 1432 Q863 1550 605 1622 L364 1835 L143 2090',
    'M1586 1030 C1493 893 1620 758 1659 641 Q1710 513 1534 430 L1386 373 L1065 49 L1030 -14',
    'M501 1389 Q501 1271 527 1183 T587 966 C616 869 690 828 778 837 L824 847',
    'M754 836 Q721 955 725 1067 L783 1288',
    'M561 1045 L726 1019 L867 957',
    'M1718 990 L1665 1268 L1615 1432 L1762 1773 L1842 2060',
    'M1201 1202 Q1170 1097 1084 1108 L996 1126 L907 1114',
  ].map((d) => new Path2D(d))
  for (const border of [true, false])
    routes.forEach((p, i) => {
      const width = i === 0 ? 14 : i <= 4 ? 8 : 5
      stroke(p, border ? '#b2aa97' : i === 0 ? '#ffe4a0' : '#fffef5', width + (border ? 2.6 : 0))
    })
  function barn(x: number, y: number, w: number, h: number, angle: number) {
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    c.fillStyle = '#71645038'
    c.fillRect(2, 3, w, h)
    c.fillStyle = sample(['#ceb7a8', '#c6b5ac', '#c7ad93', '#d9caba'])
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#fffaef4a'
    c.fillRect(0, 0, w, h * 0.5)
    c.strokeStyle = '#a99d8c'
    c.lineWidth = 1
    c.strokeRect(0, 0, w, h)
    c.restore()
  }
  for (let i = 0; i < 7; i++) {
    barn(579 + i * 19, 1031 - i * 3, 12, 9, -0.16)
    barn(587 + i * 19, 1055 - i * 3, 11, 16, -0.16)
    barn(680 - i * 2, 878 + i * 19, 21, 10, 0.14)
    barn(1604 + i * 13, 1002 - i * 3, 9, 13, -0.25)
  }
  barn(939, 1080, 16, 25, 0.22)
  barn(959, 1094, 15, 10, 0.22)
  barn(952, 1134, 36, 19, 0.12)
  barn(1003, 1140, 20, 12, -0.18)
  barn(1145, 1132, 22, 12, 0.58)
  barn(969, 873, 29, 19, 0.16)
  barn(1004, 884, 12, 11, 0.16)
  const trail = new Path2D(
    'M895 970 Q950 922 1032 957 Q1107 974 1103 1041 L1084 1108 M1035 958 Q1066 913 1050 867 T1073 772 L1190 705 M1121 1190 L1254 1387 Q1301 1524 1376 1599',
  )
  c.setLineDash([6, 5])
  stroke(trail, '#998465', 2.2)
  c.setLineDash([])
  function label(text: string, x: number, y: number, size: number, angle = 0, ink = '#536947') {
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    c.font = '600 ' + size + 'px "DM Sans Variable", sans-serif'
    c.textAlign = 'center'
    c.lineWidth = 3.5
    c.strokeStyle = '#fafcf1cc'
    c.strokeText(text, 0, 0)
    c.fillStyle = ink
    c.fillText(text, 0, 0)
    c.restore()
  }
  label('North Ridge', 338, 212, 28, -0.13)
  label('Birch Wood', 933, 703, 22)
  label('West Hollow', 642, 987, 21, 0, '#58616a')
  label('Mill Road', 682, 1345, 14, -0.45, '#8d7351')
  label('Alder River', 1413, 1038, 18, 1.37, '#377ca4')
  label('East Grove', 1891, 1515, 25, 0.31)
  label('South Downs', 802, 1847, 24, -0.35)
  label('Meadow Lane', 1064, 1119, 10, -0.14, '#776e5d')
  return canvas
}
