/* mysamsung (TV) — leitor de vídeo, com os mesmos padrões do TV Player do PC:
 *  • barra de tempo (tempo · barra · duração) e botões ⟲10 · ▶ · 10⟳ · ■ à esquerda, título + informação ao centro,
 *    Legendas · Áudio · Rácio à direita; ícone de pausa/play ao centro; aviso em cima;
 *  • menus "LEGENDAS" (Desligadas · ENCONTRADAS PARA ESTE FILME · DENTRO DO FICHEIRO), "ÁUDIO" e "RÁCIO DA IMAGEM",
 *    cada opção com título e detalhe;
 *  • legendas pela língua preferida (português por omissão; os .srt do filme primeiro); áudio em inglês por omissão;
 *  • vídeos sem a análise do PC (pasta Movies): línguas das faixas lidas do cabeçalho do MKV (mkv.js);
 *  • rácios Original, 16:9, 4:3, 21:9, Preencher, Esticar (cada filme começa no seu rácio).
 * Motor: AVPlay da Samsung (lê MP4 e MKV da pen e muda a faixa de áudio); fora da TV usa <video> (para testes).
 * As legendas .srt são desenhadas pela app; as de dentro do MKV vêm do AVPlay (texto) e são desenhadas igual. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  };
  var log = function () { };

  // ---------- ícones: os do TV Player (Segoe Fluent Icons), desenhados em SVG — a TV não tem essa fonte ----------
  function glyph(d) { return '<svg viewBox="0 -2048 2048 2048"><path fill="currentColor" d="' + d + '"/></svg>'; }
  var ICON = {
    play: glyph('M449 -122Q409 -122 374.0 -137.0Q339 -152 312.5 -178.0Q286 -204 271.0 -239.0Q256 -274 256 -314V-1734Q256 -1774 271.0 -1809.0Q286 -1844 312.0 -1870.0Q338 -1896 373.0 -1911.0Q408 -1926 448 -1926Q472 -1926 496.0 -1920.0Q520 -1914 541 -1902L1815 -1192Q1861 -1166 1887.0 -1121.0Q1913 -1076 1913 -1024Q1913 -971 1887.5 -926.5Q1862 -882 1815 -856L542 -146Q521 -134 497.0 -128.0Q473 -122 449 -122ZM1785 -1024Q1785 -1041 1776.0 -1056.5Q1767 -1072 1752 -1080L479 -1790Q465 -1798 448 -1798Q422 -1798 403.0 -1779.0Q384 -1760 384 -1734V-314Q384 -288 403.0 -269.0Q422 -250 448 -250Q465 -250 479 -258L1752 -968Q1767 -976 1776.0 -991.5Q1785 -1007 1785 -1024Z'), // E768
    pause: glyph('M320 -128Q281 -128 246.0 -143.0Q211 -158 184.5 -184.5Q158 -211 143.0 -246.0Q128 -281 128 -320V-1728Q128 -1767 143.0 -1802.0Q158 -1837 184.5 -1863.5Q211 -1890 246.0 -1905.0Q281 -1920 320 -1920H576Q615 -1920 650.0 -1905.0Q685 -1890 711.5 -1863.5Q738 -1837 753.0 -1802.0Q768 -1767 768 -1728V-320Q768 -281 753.0 -246.0Q738 -211 711.5 -184.5Q685 -158 650.0 -143.0Q615 -128 576 -128ZM1472 -128Q1433 -128 1398.0 -143.0Q1363 -158 1336.5 -184.5Q1310 -211 1295.0 -246.0Q1280 -281 1280 -320V-1728Q1280 -1767 1295.0 -1802.0Q1310 -1837 1336.5 -1863.5Q1363 -1890 1398.0 -1905.0Q1433 -1920 1472 -1920H1728Q1767 -1920 1802.0 -1905.0Q1837 -1890 1863.5 -1863.5Q1890 -1837 1905.0 -1802.0Q1920 -1767 1920 -1728V-320Q1920 -281 1905.0 -246.0Q1890 -211 1863.5 -184.5Q1837 -158 1802.0 -143.0Q1767 -128 1728 -128ZM576 -256Q602 -256 621.0 -275.0Q640 -294 640 -320V-1728Q640 -1754 621.0 -1773.0Q602 -1792 576 -1792H320Q294 -1792 275.0 -1773.0Q256 -1754 256 -1728V-320Q256 -294 275.0 -275.0Q294 -256 320 -256ZM1728 -256Q1754 -256 1773.0 -275.0Q1792 -294 1792 -320V-1728Q1792 -1754 1773.0 -1773.0Q1754 -1792 1728 -1792H1472Q1446 -1792 1427.0 -1773.0Q1408 -1754 1408 -1728V-320Q1408 -294 1427.0 -275.0Q1446 -256 1472 -256Z'), // E769
    back: glyph('M1920 -1408Q1920 -1264 1859.5 -1136.5Q1799 -1009 1689 -916L617 -15Q599 0 576 0Q550 0 531.0 -19.0Q512 -38 512 -64Q512 -78 518.0 -91.0Q524 -104 535 -113L1607 -1014Q1700 -1092 1746.0 -1195.0Q1792 -1298 1792 -1418Q1792 -1485 1773.5 -1548.0Q1755 -1611 1721.5 -1667.0Q1688 -1723 1641.5 -1769.5Q1595 -1816 1539.0 -1849.5Q1483 -1883 1420.0 -1901.5Q1357 -1920 1290 -1920Q1196 -1920 1110.5 -1891.0Q1025 -1862 953 -1802L480 -1408H960Q986 -1408 1005.0 -1389.0Q1024 -1370 1024 -1344Q1024 -1318 1005.0 -1299.0Q986 -1280 960 -1280H320Q294 -1280 275.0 -1299.0Q256 -1318 256 -1344V-1984Q256 -2010 275.0 -2029.0Q294 -2048 320 -2048Q346 -2048 365.0 -2029.0Q384 -2010 384 -1984V-1495L871 -1900Q957 -1972 1062.5 -2010.0Q1168 -2048 1280 -2048Q1413 -2048 1529.5 -1998.0Q1646 -1948 1733.0 -1861.0Q1820 -1774 1870.0 -1657.5Q1920 -1541 1920 -1408Z'), // E7A7
    fwd: glyph('M1792 -1984V-1344Q1792 -1318 1773.0 -1299.0Q1754 -1280 1728 -1280H1088Q1062 -1280 1043.0 -1299.0Q1024 -1318 1024 -1344Q1024 -1370 1043.0 -1389.0Q1062 -1408 1088 -1408H1568L1096 -1802Q1024 -1862 937.5 -1891.0Q851 -1920 758 -1920Q691 -1920 628.0 -1901.5Q565 -1883 509.0 -1849.5Q453 -1816 406.5 -1769.5Q360 -1723 326.5 -1667.0Q293 -1611 274.5 -1548.0Q256 -1485 256 -1418Q256 -1298 302.0 -1195.0Q348 -1092 441 -1014L1513 -113Q1536 -93 1536 -64Q1536 -38 1517.0 -19.0Q1498 0 1472 0Q1449 0 1431 -15L359 -916Q247 -1010 187.5 -1136.0Q128 -1262 128 -1408Q128 -1541 178.0 -1657.5Q228 -1774 315.0 -1861.0Q402 -1948 518.5 -1998.0Q635 -2048 768 -2048Q880 -2048 985.5 -2010.0Q1091 -1972 1177 -1900L1664 -1495V-1984Q1664 -2010 1683.0 -2029.0Q1702 -2048 1728 -2048Q1754 -2048 1773.0 -2029.0Q1792 -2010 1792 -1984Z'), // E7A6
    stop: glyph('M441 -128Q378 -128 321.0 -153.5Q264 -179 221.5 -221.5Q179 -264 153.5 -321.0Q128 -378 128 -441V-1607Q128 -1670 153.5 -1727.0Q179 -1784 221.5 -1826.5Q264 -1869 321.0 -1894.5Q378 -1920 441 -1920H1607Q1670 -1920 1727.0 -1894.5Q1784 -1869 1826.5 -1826.5Q1869 -1784 1894.5 -1727.0Q1920 -1670 1920 -1607V-441Q1920 -378 1894.5 -321.0Q1869 -264 1826.5 -221.5Q1784 -179 1727.0 -153.5Q1670 -128 1607 -128ZM1600 -256Q1639 -256 1674.0 -271.0Q1709 -286 1735.5 -312.5Q1762 -339 1777.0 -374.0Q1792 -409 1792 -448V-1600Q1792 -1639 1777.0 -1674.0Q1762 -1709 1735.5 -1735.5Q1709 -1762 1674.0 -1777.0Q1639 -1792 1600 -1792H448Q409 -1792 374.0 -1777.0Q339 -1762 312.5 -1735.5Q286 -1709 271.0 -1674.0Q256 -1639 256 -1600V-448Q256 -409 271.0 -374.0Q286 -339 312.5 -312.5Q339 -286 374.0 -271.0Q409 -256 448 -256Z'), // E71A
    vol0: glyph('M422 -640H192Q153 -640 118.0 -655.0Q83 -670 56.5 -696.5Q30 -723 15.0 -758.0Q0 -793 0 -832V-1216Q0 -1255 15.0 -1290.0Q30 -1325 56.5 -1351.5Q83 -1378 118.0 -1393.0Q153 -1408 192 -1408H422L732 -1719Q746 -1733 763.5 -1739.5Q781 -1746 800 -1746Q841 -1746 868.5 -1719.0Q896 -1692 896 -1651V-397Q896 -377 888.5 -360.0Q881 -343 867.5 -329.5Q854 -316 836.5 -308.5Q819 -301 800 -301Q760 -301 732 -329ZM768 -475V-1574L493 -1299Q474 -1280 448 -1280H192Q166 -1280 147.0 -1261.0Q128 -1242 128 -1216V-832Q128 -806 147.0 -787.0Q166 -768 192 -768H448Q474 -768 493 -749ZM1536 -934 1261 -659Q1242 -640 1216 -640Q1190 -640 1171.0 -659.0Q1152 -678 1152 -704Q1152 -730 1171 -749L1446 -1024L1171 -1299Q1152 -1318 1152 -1344Q1152 -1370 1171.0 -1389.0Q1190 -1408 1216 -1408Q1242 -1408 1261 -1389L1536 -1115L1811 -1389Q1830 -1408 1856 -1408Q1882 -1408 1901.0 -1389.0Q1920 -1370 1920 -1344Q1920 -1318 1901 -1299L1627 -1024L1901 -749Q1920 -730 1920 -704Q1920 -678 1901.0 -659.0Q1882 -640 1856 -640Q1830 -640 1811 -659Z'), // E74F
    vol1: glyph('M422 -640H192Q153 -640 118.0 -655.0Q83 -670 56.5 -696.5Q30 -723 15.0 -758.0Q0 -793 0 -832V-1216Q0 -1255 15.0 -1290.0Q30 -1325 56.5 -1351.5Q83 -1378 118.0 -1393.0Q153 -1408 192 -1408H422L732 -1719Q746 -1733 763.5 -1739.5Q781 -1746 800 -1746Q841 -1746 868.5 -1719.0Q896 -1692 896 -1651V-397Q896 -377 888.5 -360.0Q881 -343 868.0 -329.5Q855 -316 837.5 -308.5Q820 -301 800 -301Q760 -301 732 -329ZM768 -475V-1574L493 -1299Q474 -1280 448 -1280H192Q166 -1280 147.0 -1261.0Q128 -1242 128 -1216V-832Q128 -806 147.0 -787.0Q166 -768 192 -768H448Q474 -768 493 -749ZM1036 -699Q1036 -712 1039.5 -721.0Q1043 -730 1051 -740Q1099 -806 1125.5 -873.5Q1152 -941 1152 -1024Q1152 -1107 1125.5 -1174.5Q1099 -1242 1051 -1308Q1043 -1318 1039.5 -1327.0Q1036 -1336 1036 -1349Q1036 -1375 1055.0 -1394.0Q1074 -1413 1100 -1413Q1130 -1413 1150 -1389Q1182 -1352 1206.0 -1308.5Q1230 -1265 1246.5 -1218.0Q1263 -1171 1271.5 -1121.5Q1280 -1072 1280 -1024Q1280 -977 1271.5 -927.5Q1263 -878 1246.5 -830.5Q1230 -783 1205.5 -739.0Q1181 -695 1150 -659Q1130 -636 1100 -636Q1074 -636 1055.0 -654.0Q1036 -672 1036 -699Z'), // E993
    vol2: glyph('M422 -640H192Q153 -640 118.0 -655.0Q83 -670 56.5 -696.5Q30 -723 15.0 -758.0Q0 -793 0 -832V-1216Q0 -1255 15.0 -1290.0Q30 -1325 56.5 -1351.5Q83 -1378 118.0 -1393.0Q153 -1408 192 -1408H422L732 -1719Q746 -1733 763.5 -1739.5Q781 -1746 800 -1746Q841 -1746 868.5 -1719.0Q896 -1692 896 -1651V-397Q896 -377 888.5 -360.0Q881 -343 868.0 -329.5Q855 -316 837.5 -308.5Q820 -301 800 -301Q760 -301 732 -329ZM1284 -455Q1284 -471 1289.5 -481.5Q1295 -492 1306 -503Q1416 -611 1476.0 -739.0Q1536 -867 1536 -1024Q1536 -1181 1476.0 -1309.0Q1416 -1437 1306 -1545Q1295 -1556 1289.5 -1566.5Q1284 -1577 1284 -1593Q1284 -1619 1303.5 -1637.5Q1323 -1656 1349 -1656Q1363 -1656 1372.0 -1652.5Q1381 -1649 1392 -1640Q1423 -1614 1452.5 -1581.0Q1482 -1548 1508.0 -1511.0Q1534 -1474 1555.5 -1435.5Q1577 -1397 1593 -1360Q1664 -1200 1664 -1024Q1664 -848 1593 -688Q1578 -653 1556.0 -614.0Q1534 -575 1507.5 -537.0Q1481 -499 1451.5 -465.5Q1422 -432 1392 -408Q1382 -400 1372.0 -396.0Q1362 -392 1349 -392Q1323 -392 1303.5 -410.5Q1284 -429 1284 -455ZM768 -475V-1574L493 -1299Q474 -1280 448 -1280H192Q166 -1280 147.0 -1261.0Q128 -1242 128 -1216V-832Q128 -806 147.0 -787.0Q166 -768 192 -768H448Q474 -768 493 -749ZM1036 -699Q1036 -712 1039.5 -721.0Q1043 -730 1051 -740Q1099 -806 1125.5 -873.5Q1152 -941 1152 -1024Q1152 -1107 1125.5 -1174.5Q1099 -1242 1051 -1308Q1043 -1318 1039.5 -1327.0Q1036 -1336 1036 -1349Q1036 -1375 1055.0 -1394.0Q1074 -1413 1100 -1413Q1130 -1413 1150 -1389Q1182 -1352 1206.0 -1308.5Q1230 -1265 1246.5 -1218.0Q1263 -1171 1271.5 -1121.5Q1280 -1072 1280 -1024Q1280 -977 1271.5 -927.5Q1263 -878 1246.5 -830.5Q1230 -783 1205.5 -739.0Q1181 -695 1150 -659Q1130 -636 1100 -636Q1074 -636 1055.0 -654.0Q1036 -672 1036 -699Z'), // E994
    vol3: glyph('M1536 -225Q1536 -242 1542.5 -252.5Q1549 -263 1560 -275Q1574 -289 1590.0 -301.5Q1606 -314 1621 -328Q1693 -394 1749.0 -474.5Q1805 -555 1843.0 -645.0Q1881 -735 1900.5 -831.0Q1920 -927 1920 -1024Q1920 -1120 1900.5 -1216.5Q1881 -1313 1842.5 -1403.5Q1804 -1494 1748.5 -1575.0Q1693 -1656 1621 -1721Q1606 -1735 1590.0 -1747.5Q1574 -1760 1560 -1774Q1548 -1786 1542.0 -1796.0Q1536 -1806 1536 -1824Q1536 -1851 1554.5 -1869.0Q1573 -1887 1600 -1887Q1612 -1887 1621.0 -1883.5Q1630 -1880 1640 -1873Q1685 -1844 1729.0 -1799.0Q1773 -1754 1812.5 -1702.5Q1852 -1651 1885.0 -1597.0Q1918 -1543 1941 -1495Q1994 -1384 2021.0 -1265.5Q2048 -1147 2048 -1024Q2048 -902 2021.0 -782.5Q1994 -663 1941 -553Q1918 -506 1885.0 -451.5Q1852 -397 1812.0 -345.5Q1772 -294 1728.0 -249.0Q1684 -204 1640 -175Q1629 -168 1620.5 -164.5Q1612 -161 1600 -161Q1574 -161 1555.0 -180.0Q1536 -199 1536 -225ZM422 -640H192Q153 -640 118.0 -655.0Q83 -670 56.5 -696.5Q30 -723 15.0 -758.0Q0 -793 0 -832V-1216Q0 -1255 15.0 -1290.0Q30 -1325 56.5 -1351.5Q83 -1378 118.0 -1393.0Q153 -1408 192 -1408H422L732 -1719Q746 -1733 763.5 -1739.5Q781 -1746 800 -1746Q841 -1746 868.5 -1719.0Q896 -1692 896 -1651V-397Q896 -377 888.5 -360.0Q881 -343 867.5 -329.5Q854 -316 836.5 -308.5Q819 -301 800 -301Q760 -301 732 -329ZM1284 -455Q1284 -472 1289.5 -481.0Q1295 -490 1306 -503Q1361 -565 1404.0 -622.0Q1447 -679 1476.0 -739.5Q1505 -800 1520.5 -869.0Q1536 -938 1536 -1024Q1536 -1110 1520.5 -1179.0Q1505 -1248 1476.0 -1308.5Q1447 -1369 1404.0 -1426.0Q1361 -1483 1306 -1545Q1295 -1558 1289.5 -1567.0Q1284 -1576 1284 -1593Q1284 -1619 1303.5 -1637.5Q1323 -1656 1349 -1656Q1364 -1656 1372.0 -1652.5Q1380 -1649 1392 -1640Q1422 -1617 1451.5 -1583.5Q1481 -1550 1507.5 -1512.0Q1534 -1474 1556.0 -1434.5Q1578 -1395 1593 -1360Q1664 -1200 1664 -1024Q1664 -848 1593 -688Q1579 -656 1556.5 -615.5Q1534 -575 1507.0 -535.5Q1480 -496 1450.5 -462.0Q1421 -428 1392 -408Q1381 -401 1371.5 -396.5Q1362 -392 1349 -392Q1323 -392 1303.5 -410.5Q1284 -429 1284 -455ZM768 -475V-1574L493 -1299Q474 -1280 448 -1280H192Q166 -1280 147.0 -1261.0Q128 -1242 128 -1216V-832Q128 -806 147.0 -787.0Q166 -768 192 -768H448Q474 -768 493 -749ZM1036 -699Q1036 -713 1039.5 -721.0Q1043 -729 1051 -740Q1074 -775 1093.0 -807.5Q1112 -840 1125.0 -873.5Q1138 -907 1145.0 -943.5Q1152 -980 1152 -1024Q1152 -1067 1145.0 -1104.0Q1138 -1141 1125.0 -1174.5Q1112 -1208 1093.0 -1240.5Q1074 -1273 1051 -1308Q1043 -1319 1039.5 -1327.0Q1036 -1335 1036 -1349Q1036 -1375 1055.0 -1394.0Q1074 -1413 1100 -1413Q1117 -1413 1128.0 -1407.0Q1139 -1401 1150 -1389Q1182 -1354 1206.0 -1310.5Q1230 -1267 1246.5 -1218.5Q1263 -1170 1271.5 -1120.0Q1280 -1070 1280 -1024Q1280 -980 1271.5 -929.5Q1263 -879 1246.5 -829.5Q1230 -780 1205.5 -735.5Q1181 -691 1150 -659Q1129 -636 1100 -636Q1074 -636 1055.0 -654.5Q1036 -673 1036 -699Z'), // E767
    subs: glyph('M376 -256Q301 -256 232.5 -286.5Q164 -317 112.5 -368.5Q61 -420 30.5 -488.5Q0 -557 0 -632V-1416Q0 -1491 30.5 -1559.5Q61 -1628 112.5 -1679.5Q164 -1731 232.5 -1761.5Q301 -1792 376 -1792H1672Q1747 -1792 1815.5 -1761.5Q1884 -1731 1935.5 -1679.5Q1987 -1628 2017.5 -1559.5Q2048 -1491 2048 -1416V-632Q2048 -557 2017.5 -488.5Q1987 -420 1935.5 -368.5Q1884 -317 1815.5 -286.5Q1747 -256 1672 -256ZM1669 -384Q1719 -384 1764.5 -404.5Q1810 -425 1844.5 -459.5Q1879 -494 1899.5 -539.5Q1920 -585 1920 -635V-1413Q1920 -1463 1899.5 -1508.5Q1879 -1554 1844.5 -1588.5Q1810 -1623 1764.5 -1643.5Q1719 -1664 1669 -1664H379Q329 -1664 283.5 -1643.5Q238 -1623 203.5 -1588.5Q169 -1554 148.5 -1508.5Q128 -1463 128 -1413V-635Q128 -585 148.5 -539.5Q169 -494 203.5 -459.5Q238 -425 283.5 -404.5Q329 -384 379 -384ZM384 -1024Q384 -1092 402.0 -1160.5Q420 -1229 456.5 -1283.5Q493 -1338 549.5 -1372.0Q606 -1406 684 -1406Q708 -1406 744.0 -1397.5Q780 -1389 813.5 -1372.5Q847 -1356 871.5 -1332.5Q896 -1309 896 -1280Q896 -1254 877.0 -1235.0Q858 -1216 832 -1216Q815 -1216 801.0 -1225.5Q787 -1235 771.0 -1247.0Q755 -1259 735.0 -1268.5Q715 -1278 685 -1278Q636 -1278 603.0 -1253.5Q570 -1229 549.5 -1191.5Q529 -1154 520.5 -1109.0Q512 -1064 512 -1024Q512 -984 520.5 -939.0Q529 -894 549.5 -856.5Q570 -819 603.0 -794.5Q636 -770 685 -770Q715 -770 735.0 -779.5Q755 -789 771.0 -801.0Q787 -813 801.0 -822.5Q815 -832 832 -832Q858 -832 877.0 -813.0Q896 -794 896 -768Q896 -739 871.5 -715.5Q847 -692 813.5 -675.5Q780 -659 744.0 -650.5Q708 -642 684 -642Q606 -642 549.5 -676.0Q493 -710 456.5 -764.5Q420 -819 402.0 -887.5Q384 -956 384 -1024ZM1088 -1024Q1088 -1092 1106.0 -1160.5Q1124 -1229 1160.5 -1283.5Q1197 -1338 1253.5 -1372.0Q1310 -1406 1388 -1406Q1412 -1406 1448.0 -1397.5Q1484 -1389 1517.5 -1372.5Q1551 -1356 1575.5 -1332.5Q1600 -1309 1600 -1280Q1600 -1254 1581.0 -1235.0Q1562 -1216 1536 -1216Q1519 -1216 1505.0 -1225.5Q1491 -1235 1475.0 -1247.0Q1459 -1259 1439.0 -1268.5Q1419 -1278 1389 -1278Q1340 -1278 1307.0 -1253.5Q1274 -1229 1253.5 -1191.5Q1233 -1154 1224.5 -1109.0Q1216 -1064 1216 -1024Q1216 -984 1224.5 -939.0Q1233 -894 1253.5 -856.5Q1274 -819 1307.0 -794.5Q1340 -770 1389 -770Q1419 -770 1439.0 -779.5Q1459 -789 1475.0 -801.0Q1491 -813 1505.0 -822.5Q1519 -832 1536 -832Q1562 -832 1581.0 -813.0Q1600 -794 1600 -768Q1600 -739 1575.5 -715.5Q1551 -692 1517.5 -675.5Q1484 -659 1448.0 -650.5Q1412 -642 1388 -642Q1310 -642 1253.5 -676.0Q1197 -710 1160.5 -764.5Q1124 -819 1106.0 -887.5Q1088 -956 1088 -1024Z'), // E7F0
    lang: glyph('M466 -792Q365 -819 280.0 -878.5Q195 -938 132.5 -1019.0Q70 -1100 35.0 -1198.0Q0 -1296 0 -1400Q0 -1489 22.5 -1572.0Q45 -1655 86.0 -1727.0Q127 -1799 185.0 -1858.0Q243 -1917 314.0 -1959.5Q385 -2002 467.5 -2025.0Q550 -2048 640 -2048Q773 -2048 889.5 -1998.0Q1006 -1948 1093.0 -1861.0Q1180 -1774 1230.0 -1657.5Q1280 -1541 1280 -1408H1152Q1152 -1440 1148.0 -1472.0Q1144 -1504 1136 -1536H891Q893 -1504 894.5 -1472.0Q896 -1440 896 -1408Q896 -1343 890.5 -1281.0Q885 -1219 877 -1155V-1152H533Q538 -1123 544.5 -1095.5Q551 -1068 559 -1040ZM533 -1664H747Q743 -1685 734.0 -1724.5Q725 -1764 711.5 -1804.5Q698 -1845 680.0 -1878.0Q662 -1911 641 -1920H639Q618 -1911 600.0 -1878.0Q582 -1845 568.5 -1804.5Q555 -1764 546.0 -1724.5Q537 -1685 533 -1664ZM196 -1664H403Q421 -1781 464 -1889Q379 -1858 310.0 -1800.0Q241 -1742 196 -1664ZM1084 -1664Q1039 -1742 970.0 -1800.0Q901 -1858 816 -1889Q859 -1781 877 -1664ZM144 -1536Q136 -1504 132.0 -1472.0Q128 -1440 128 -1408Q128 -1376 132.0 -1344.0Q136 -1312 144 -1280H389Q387 -1312 385.5 -1344.0Q384 -1376 384 -1408Q384 -1440 385.5 -1472.0Q387 -1504 389 -1536ZM763 -1536H517Q515 -1504 513.5 -1472.0Q512 -1440 512 -1408Q512 -1376 513.5 -1344.0Q515 -1312 517 -1280H763Q765 -1312 766.5 -1344.0Q768 -1376 768 -1408Q768 -1440 766.5 -1472.0Q765 -1504 763 -1536ZM2048 -1216V-1024Q2048 -998 2029.0 -979.0Q2010 -960 1984 -960Q1958 -960 1939.0 -979.0Q1920 -998 1920 -1024V-1152H1152V-1024Q1152 -998 1133.0 -979.0Q1114 -960 1088 -960Q1062 -960 1043.0 -979.0Q1024 -998 1024 -1024V-1216Q1024 -1242 1043.0 -1261.0Q1062 -1280 1088 -1280H1472Q1472 -1288 1471.5 -1296.5Q1471 -1305 1471 -1314Q1471 -1331 1473.0 -1347.5Q1475 -1364 1481.5 -1377.5Q1488 -1391 1501.0 -1399.5Q1514 -1408 1536 -1408Q1558 -1408 1570.5 -1399.5Q1583 -1391 1589.5 -1377.5Q1596 -1364 1598.0 -1347.5Q1600 -1331 1600 -1314V-1280H1984Q2010 -1280 2029.0 -1261.0Q2048 -1242 2048 -1216ZM197 -1152Q242 -1074 311.0 -1016.5Q380 -959 464 -927Q421 -1035 403 -1152ZM2048 -704Q2048 -678 2029.0 -659.0Q2010 -640 1984 -640H1664V-384Q1664 -357 1654.0 -334.0Q1644 -311 1626.5 -293.5Q1609 -276 1586.0 -266.0Q1563 -256 1536 -256H1472Q1446 -256 1427.0 -275.0Q1408 -294 1408 -320Q1408 -342 1416.5 -354.5Q1425 -367 1438.5 -373.5Q1452 -380 1468.5 -382.0Q1485 -384 1502 -384H1536V-640H1216Q1190 -640 1171.0 -659.0Q1152 -678 1152 -704Q1152 -730 1171.0 -749.0Q1190 -768 1216 -768H1536Q1536 -781 1544.5 -799.0Q1553 -817 1565.0 -835.0Q1577 -853 1589.0 -869.0Q1601 -885 1608 -896H1344Q1318 -896 1299.0 -915.0Q1280 -934 1280 -960Q1280 -986 1299.0 -1005.0Q1318 -1024 1344 -1024H1728Q1754 -1024 1773.0 -1005.0Q1792 -986 1792 -960Q1792 -941 1781 -925L1677 -768H1984Q2010 -768 2029.0 -749.0Q2048 -730 2048 -704ZM1120 -192Q1120 -165 1101.5 -146.5Q1083 -128 1056 -128Q1036 -128 1019.5 -139.5Q1003 -151 996 -170L916 -384H620L540 -170Q533 -151 516.5 -139.5Q500 -128 480 -128Q454 -128 435.0 -147.0Q416 -166 416 -192Q416 -206 420 -215L516 -469Q565 -598 612.5 -726.0Q660 -854 708 -983Q715 -1002 732.0 -1011.0Q749 -1020 768 -1020Q788 -1020 804.0 -1011.0Q820 -1002 828 -983Q876 -854 923.0 -726.0Q970 -598 1020 -469L1116 -215Q1120 -206 1120 -192ZM768 -778 668 -512H868Z'), // F2B7 (LocaleLanguage: língua do áudio)
    audio: glyph('M1792 -1938V-441Q1792 -376 1766.0 -319.0Q1740 -262 1696.0 -219.5Q1652 -177 1594.0 -152.5Q1536 -128 1472 -128Q1405 -128 1347.0 -153.0Q1289 -178 1245.5 -221.5Q1202 -265 1177.0 -323.0Q1152 -381 1152 -448Q1152 -512 1176.5 -570.0Q1201 -628 1243.5 -672.0Q1286 -716 1343.0 -742.0Q1400 -768 1465 -768Q1519 -768 1570.0 -752.5Q1621 -737 1664 -704V-1444L768 -1108V-313Q768 -248 742.0 -191.0Q716 -134 672.0 -91.5Q628 -49 570.0 -24.5Q512 0 448 0Q381 0 323.0 -25.0Q265 -50 221.5 -93.5Q178 -137 153.0 -195.0Q128 -253 128 -320Q128 -384 152.5 -442.0Q177 -500 219.5 -544.0Q262 -588 319.0 -614.0Q376 -640 441 -640Q495 -640 545.5 -624.5Q596 -609 639 -577L635 -1577Q635 -1606 652.5 -1631.5Q670 -1657 698 -1668L1663 -2028Q1678 -2034 1696 -2034Q1736 -2034 1764.0 -2006.0Q1792 -1978 1792 -1938ZM764 -1556V-1244L1664 -1580V-1892ZM1664 -448Q1664 -487 1649.0 -522.0Q1634 -557 1607.5 -583.5Q1581 -610 1546.0 -625.0Q1511 -640 1472 -640Q1433 -640 1398.0 -625.0Q1363 -610 1336.5 -583.5Q1310 -557 1295.0 -522.0Q1280 -487 1280 -448Q1280 -409 1295.0 -374.0Q1310 -339 1336.5 -312.5Q1363 -286 1398.0 -271.0Q1433 -256 1472 -256Q1511 -256 1546.0 -271.0Q1581 -286 1607.5 -312.5Q1634 -339 1649.0 -374.0Q1664 -409 1664 -448ZM640 -321Q640 -360 625.0 -395.0Q610 -430 583.5 -456.0Q557 -482 522.0 -497.0Q487 -512 448 -512Q409 -512 374.0 -497.0Q339 -482 312.5 -455.5Q286 -429 271.0 -394.0Q256 -359 256 -320Q256 -281 271.0 -246.0Q286 -211 312.5 -184.5Q339 -158 374.0 -143.0Q409 -128 448 -128Q488 -128 523.0 -143.5Q558 -159 584.0 -185.0Q610 -211 625.0 -246.5Q640 -282 640 -321Z'), // E8D6
    aspect: glyph('M0 -1216V-1541Q0 -1591 20.5 -1636.5Q41 -1682 75.5 -1716.5Q110 -1751 155.5 -1771.5Q201 -1792 251 -1792H289Q306 -1792 323.0 -1790.0Q340 -1788 353.5 -1781.5Q367 -1775 375.5 -1762.5Q384 -1750 384 -1728Q384 -1702 365.0 -1683.0Q346 -1664 320 -1664H275Q244 -1664 217.5 -1658.0Q191 -1652 165 -1626Q128 -1589 128 -1536V-1216Q128 -1190 109.0 -1171.0Q90 -1152 64 -1152Q38 -1152 19.0 -1171.0Q0 -1190 0 -1216ZM704 -256Q665 -256 630.0 -271.0Q595 -286 568.5 -312.5Q542 -339 527.0 -374.0Q512 -409 512 -448V-1600Q512 -1639 527.0 -1674.0Q542 -1709 568.5 -1735.5Q595 -1762 630.0 -1777.0Q665 -1792 704 -1792H1344Q1383 -1792 1418.0 -1777.0Q1453 -1762 1479.5 -1735.5Q1506 -1709 1521.0 -1674.0Q1536 -1639 1536 -1600V-448Q1536 -409 1521.0 -374.0Q1506 -339 1479.5 -312.5Q1453 -286 1418.0 -271.0Q1383 -256 1344 -256ZM1664 -1728Q1664 -1754 1683.0 -1773.0Q1702 -1792 1728 -1792H1797Q1847 -1792 1892.5 -1771.5Q1938 -1751 1972.5 -1716.5Q2007 -1682 2027.5 -1636.5Q2048 -1591 2048 -1541V-1216Q2048 -1190 2029.0 -1171.0Q2010 -1152 1984 -1152Q1958 -1152 1939.0 -1171.0Q1920 -1190 1920 -1216V-1536Q1920 -1562 1910.0 -1585.0Q1900 -1608 1882 -1626Q1856 -1652 1829.5 -1658.0Q1803 -1664 1773 -1664H1728Q1702 -1664 1683.0 -1683.0Q1664 -1702 1664 -1728ZM1344 -384Q1370 -384 1389.0 -403.0Q1408 -422 1408 -448V-1600Q1408 -1626 1389.0 -1645.0Q1370 -1664 1344 -1664H704Q678 -1664 659.0 -1645.0Q640 -1626 640 -1600V-448Q640 -422 659.0 -403.0Q678 -384 704 -384ZM251 -256Q201 -256 155.5 -276.5Q110 -297 75.5 -331.5Q41 -366 20.5 -411.5Q0 -457 0 -507V-832Q0 -858 19.0 -877.0Q38 -896 64 -896Q90 -896 109.0 -877.0Q128 -858 128 -832V-512Q128 -458 165 -421Q190 -396 217.5 -389.5Q245 -383 275 -383Q286 -383 297.0 -383.5Q308 -384 320 -384Q346 -384 365.0 -365.0Q384 -346 384 -320Q384 -294 365.0 -275.0Q346 -256 320 -256ZM1664 -320Q1664 -346 1683.0 -365.0Q1702 -384 1728 -384Q1740 -384 1751.0 -383.5Q1762 -383 1773 -383Q1803 -383 1830.0 -389.5Q1857 -396 1882 -421Q1920 -459 1920 -512V-832Q1920 -858 1939.0 -877.0Q1958 -896 1984 -896Q2010 -896 2029.0 -877.0Q2048 -858 2048 -832V-507Q2048 -457 2027.5 -411.5Q2007 -366 1972.5 -331.5Q1938 -297 1892.5 -276.5Q1847 -256 1797 -256Q1789 -256 1779.5 -255.5Q1770 -255 1759 -255Q1742 -255 1725.0 -257.0Q1708 -259 1694.5 -265.5Q1681 -272 1672.5 -285.0Q1664 -298 1664 -320Z'), // E799
    sync: glyph('M2048 -1856V-1344Q2048 -1318 2029.0 -1299.0Q2010 -1280 1984 -1280H1472Q1446 -1280 1427.0 -1299.0Q1408 -1318 1408 -1344Q1408 -1370 1427.0 -1389.0Q1446 -1408 1472 -1408H1833Q1778 -1528 1692.5 -1623.0Q1607 -1718 1500.0 -1784.0Q1393 -1850 1269.5 -1885.0Q1146 -1920 1015 -1920Q904 -1920 796.5 -1891.0Q689 -1862 593.0 -1809.0Q497 -1756 415.0 -1681.0Q333 -1606 272 -1514Q233 -1455 205 -1389Q198 -1373 192.5 -1356.0Q187 -1339 179 -1323Q168 -1303 156.0 -1291.5Q144 -1280 119 -1280Q93 -1280 74.0 -1299.0Q55 -1318 55 -1344Q55 -1356 58 -1365Q111 -1515 207.0 -1640.0Q303 -1765 429.0 -1856.0Q555 -1947 704.5 -1997.5Q854 -2048 1013 -2048Q1154 -2048 1288.0 -2012.0Q1422 -1976 1539.5 -1908.5Q1657 -1841 1754.5 -1742.5Q1852 -1644 1920 -1520V-1856Q1920 -1882 1939.0 -1901.0Q1958 -1920 1984 -1920Q2010 -1920 2029.0 -1901.0Q2048 -1882 2048 -1856ZM1980 -704Q1980 -687 1966.5 -653.5Q1953 -620 1935.0 -584.0Q1917 -548 1898.5 -515.0Q1880 -482 1869 -466Q1798 -360 1704.5 -274.0Q1611 -188 1502.0 -127.0Q1393 -66 1271.5 -33.0Q1150 0 1021 0Q883 0 752.5 -33.5Q622 -67 506.5 -131.5Q391 -196 294.0 -290.0Q197 -384 128 -504V-192Q128 -166 109.0 -147.0Q90 -128 64 -128Q38 -128 19.0 -147.0Q0 -166 0 -192V-704Q0 -730 19.0 -749.0Q38 -768 64 -768H576Q602 -768 621.0 -749.0Q640 -730 640 -704Q640 -678 621.0 -659.0Q602 -640 576 -640H201Q256 -520 342.0 -425.0Q428 -330 534.5 -264.0Q641 -198 764.5 -163.0Q888 -128 1019 -128Q1130 -128 1237.0 -156.5Q1344 -185 1440.5 -238.0Q1537 -291 1619.0 -366.0Q1701 -441 1762 -534Q1801 -593 1829 -659Q1836 -675 1841.5 -692.0Q1847 -709 1855 -725Q1866 -745 1878.0 -756.5Q1890 -768 1915 -768Q1942 -768 1961.0 -749.5Q1980 -731 1980 -704Z'), // E895 (Sync: sincronizar legendas)
    minus: glyph('M192 -1024Q166 -1024 147.0 -1043.0Q128 -1062 128 -1088Q128 -1114 147.0 -1133.0Q166 -1152 192 -1152H1728Q1754 -1152 1773.0 -1133.0Q1792 -1114 1792 -1088Q1792 -1062 1773.0 -1043.0Q1754 -1024 1728 -1024Z'), // E738
    reset: glyph('M2048 -1024Q2048 -882 2011.5 -751.0Q1975 -620 1908.5 -506.5Q1842 -393 1748.5 -299.5Q1655 -206 1541.5 -139.5Q1428 -73 1297.0 -36.5Q1166 0 1024 0Q882 0 751.0 -36.5Q620 -73 506.0 -139.5Q392 -206 299.0 -299.0Q206 -392 139.5 -506.0Q73 -620 36.5 -751.0Q0 -882 0 -1024Q0 -1166 36.5 -1297.0Q73 -1428 139.5 -1541.5Q206 -1655 299.5 -1748.5Q393 -1842 506.5 -1908.5Q620 -1975 751.0 -2011.5Q882 -2048 1024 -2048Q1135 -2048 1241.0 -2024.5Q1347 -2001 1445.0 -1957.0Q1543 -1913 1630.5 -1848.0Q1718 -1783 1792 -1701V-1984Q1792 -2010 1811.0 -2029.0Q1830 -2048 1856 -2048Q1882 -2048 1901.0 -2029.0Q1920 -2010 1920 -1984Q1920 -1924 1920 -1863L1921 -1623Q1921 -1563 1921 -1502Q1921 -1485 1919.0 -1468.5Q1917 -1452 1910.0 -1438.5Q1903 -1425 1890.0 -1416.5Q1877 -1408 1856 -1408H1344Q1318 -1408 1299.0 -1427.0Q1280 -1446 1280 -1472Q1280 -1498 1299.0 -1517.0Q1318 -1536 1344 -1536H1759Q1696 -1626 1614.5 -1697.0Q1533 -1768 1438.0 -1817.5Q1343 -1867 1238.0 -1893.5Q1133 -1920 1024 -1920Q900 -1920 785.5 -1888.0Q671 -1856 571.5 -1797.5Q472 -1739 390.5 -1657.5Q309 -1576 250.5 -1476.5Q192 -1377 160.0 -1262.5Q128 -1148 128 -1024Q128 -900 160.0 -785.5Q192 -671 250.0 -571.5Q308 -472 390.0 -390.0Q472 -308 571.5 -250.0Q671 -192 785.5 -160.0Q900 -128 1024 -128Q1145 -128 1258.5 -158.5Q1372 -189 1471.5 -246.5Q1571 -304 1654.5 -387.0Q1738 -470 1799 -574Q1861 -680 1890.5 -791.0Q1920 -902 1920 -1024Q1920 -1050 1939.0 -1069.0Q1958 -1088 1984 -1088Q2010 -1088 2029.0 -1069.0Q2048 -1050 2048 -1024Z'), // E72C (Refresh: repor a sincronização)
    plus: glyph('M1792 -1088Q1792 -1062 1773.0 -1043.0Q1754 -1024 1728 -1024H1024V-320Q1024 -294 1005.0 -275.0Q986 -256 960 -256Q934 -256 915.0 -275.0Q896 -294 896 -320V-1024H192Q166 -1024 147.0 -1043.0Q128 -1062 128 -1088Q128 -1114 147.0 -1133.0Q166 -1152 192 -1152H896V-1856Q896 -1882 915.0 -1901.0Q934 -1920 960 -1920Q986 -1920 1005.0 -1901.0Q1024 -1882 1024 -1856V-1152H1728Q1754 -1152 1773.0 -1133.0Q1792 -1114 1792 -1088Z'), // E710
    check: glyph('M256 -960Q256 -986 275.0 -1005.0Q294 -1024 320 -1024Q346 -1024 365 -1005L768 -603L1683 -1517Q1702 -1536 1728 -1536Q1754 -1536 1773.0 -1517.0Q1792 -1498 1792 -1472Q1792 -1446 1773 -1427L813 -467Q794 -448 768 -448Q742 -448 723 -467L275 -915Q256 -934 256 -960Z') // E73E
  };

  // ---------- rácios (os mesmos do TV Player) ----------
  var ASPECTS = [
    { id: 'original', title: 'Original', detail: 'O rácio do filme, sem cortes nem deformação' },
    { id: '16:9', title: '16:9', detail: 'Panorâmico, como a TV (16:9 Padrão)' },
    { id: '4:3', title: '4:3', detail: 'Clássico, com barras nos lados (como o 4:3 da TV)' },
    { id: '21:9', title: '21:9', detail: 'Cinema (scope), com barras em cima e em baixo' },
    { id: 'fill', title: 'Preencher', detail: 'Ocupa o ecrã todo, cortando as margens — sem barras pretas' },
    { id: 'stretch', title: 'Esticar', detail: 'Ocupa o ecrã todo, deformando a imagem' }
  ];
  var SUB_SIZES = [{ id: 's', title: 'Pequeno' }, { id: 'm', title: 'Médio' }, { id: 'l', title: 'Grande' }];

  var prefs = store.get('playerPrefs', { subLang: 'pt', audioLang: null, subSize: 'm' });
  if (!('subLang' in prefs)) prefs.subLang = 'pt';
  function savePrefs() { store.set('playerPrefs', prefs); }

  // ================= motores =================

  // AVPlay (TV): plano de vídeo por baixo da página (a página fica transparente nessa zona).
  function AvEngine(ev) {
    var av = webapis.avplay, dur = 0, triedAlt = false, startAt = 0, started = false;
    this.name = 'avplay';
    // (sem <object>: a política de segurança da app bloqueia-o; o AVPlay desenha por baixo da página transparente)
    $('stage').innerHTML = '';
    function listener() {
      return {
        onbufferingstart: function () { ev.buffering(true); },
        onbufferingcomplete: function () { ev.buffering(false); },
        onstreamcompleted: function () { ev.ended(); },
        oncurrentplaytime: function () { },
        onerror: function (e) { log('avplay erro: ' + e); ev.error('A TV não conseguiu reproduzir este vídeo (' + e + ').'); },
        onevent: function (t, d) { log('avplay evento: ' + t + ' ' + d); },
        // legendas de dentro do ficheiro (só quando se escolhe uma faixa da TV): texto e quanto tempo fica
        onsubtitlechange: function (duration, text) { if (ev.subtitle) ev.subtitle(String(text || ''), +duration || 0); }
      };
    }
    function prepare(u) {

      try { av.close(); } catch (e) { }
      av.open(u);
      av.setDisplayRect(0, 0, 1920, 1080);
      try { av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'); } catch (e) { }
      av.setListener(listener());
      av.prepareAsync(function () {
        dur = av.getDuration() / 1000;
        var begin = function () {
          av.play();
          started = true;
          ev.ready();
        };
        if (startAt > 0) {
          try { av.seekTo(Math.floor(startAt * 1000), begin, begin); } catch (e) { begin(); }
        } else begin();
      }, function (e) {
        log('avplay prepare (' + u + '): ' + (e && (e.name || e.message) || e));
        // caminho da pen com ou sem "file://"
        if (!triedAlt) { triedAlt = true; prepare(/^file:\/\//.test(u) ? u.replace(/^file:\/\//, '') : 'file://' + u); return; }
        ev.error('A TV não conseguiu abrir o vídeo.<br>Confirma que a pen ou o disco USB está ligado.');
      });
    }
    this.open = function (path, start) { startAt = start || 0; triedAlt = false; prepare(path); };
    this.play = function () { try { av.play(); } catch (e) { } };
    this.pause = function () { try { av.pause(); } catch (e) { } };
    this.paused = function () { var s = ''; try { s = av.getState(); } catch (e) { } return s !== 'PLAYING'; };
    this.time = function () { try { return av.getCurrentTime() / 1000; } catch (e) { return 0; } };
    this.duration = function () { return dur; };
    this.seek = function (sec, done) {
      try { av.seekTo(Math.max(0, Math.floor(sec * 1000)), function () { if (done) done(); }, function (e) { log('seek: ' + e); if (done) done(); }); }
      catch (e) { log('seek: ' + e.message); if (done) done(); }
    };
    // faixas de áudio do ficheiro, pela ordem do ficheiro: [{ index, lang }]
    this.audioTracks = function () {
      var out = [];
      try {
        var all = av.getTotalTrackInfo();
        for (var i = 0; i < all.length; i++) if (all[i].type === 'AUDIO') {
          var x = {}; try { x = JSON.parse(all[i].extra_info); } catch (e) { }
          out.push({ index: all[i].index, lang: x.language || null, codec: x.fourCC || '', channels: x.channels || 0 });
        }
      } catch (e) { log('faixas: ' + e.message); }
      return out;
    };
    // faixa de áudio que está mesmo a tocar (índice do getTotalTrackInfo), ou null se a TV não disser
    function currentAudio() {
      try {
        var s = av.getCurrentStreamInfo();
        for (var i = 0; i < s.length; i++) if (s[i].type === 'AUDIO') return +s[i].index;
      } catch (e) { }
      return null;
    }
    // A TV às vezes aceita a troca sem erro mas continua na faixa antiga (sobretudo logo a seguir a começar a tocar):
    // confirma e volta a pedir, até 4 vezes; se mesmo assim não pegar, um salto para o mesmo sítio obriga a mudar.
    var audioWant = null, audioTimer = null;
    // faixas de legendas de texto dentro do ficheiro (MKV): [{ index, lang }]
    this.textTracks = function () {
      var out = [];
      try {
        var all = av.getTotalTrackInfo();
        for (var i = 0; i < all.length; i++) if (all[i].type === 'TEXT') {
          var x = {}; try { x = JSON.parse(all[i].extra_info); } catch (e) { }
          out.push({ index: all[i].index, lang: x.track_lang || x.language || null, codec: x.subtitle_type || x.fourCC || '' });
        }
      } catch (e) { log('legendas do ficheiro: ' + e.message); }
      return out;
    };
    this.setText = function (track) {
      try {
        if (!track) { av.setSilentSubtitle(true); return true; }
        av.setSelectTrack('TEXT', track.index);
        av.setSilentSubtitle(false);
        return true;
      } catch (e) { log('legendas do ficheiro: ' + e.message); return false; }
    };
    this.setAudio = function (track) {
      audioWant = track.index;
      clearTimeout(audioTimer);
      try { av.setSelectTrack('AUDIO', track.index); } catch (e) { log('áudio: ' + e.message); return false; }
      var tries = 0;
      (function check() {
        audioTimer = setTimeout(function () {
          if (audioWant !== track.index) return;
          var now = currentAudio();
          if (now === null || now === track.index) { if (tries) log('áudio: faixa ' + track.index + ' ativa (tentativa ' + (tries + 1) + ')'); return; }
          tries++;
          log('áudio: pedi a faixa ' + track.index + ' mas está a tocar a ' + now + ' — tentativa ' + (tries + 1));
          try {
            av.setSelectTrack('AUDIO', track.index);
            if (tries >= 3) av.seekTo(Math.max(0, av.getCurrentTime() - 500), function () { }, function () { });
          } catch (e) { log('áudio: ' + e.message); }
          if (tries < 5) check();
        }, 900);
      })();
      return true;
    };
    this.videoSize = function () {
      try {
        var all = av.getTotalTrackInfo();
        for (var i = 0; i < all.length; i++) if (all[i].type === 'VIDEO') {
          var x = JSON.parse(all[i].extra_info);
          return { w: +x.Width || 0, h: +x.Height || 0 };
        }
      } catch (e) { }
      return null;
    };
    // como no TV Player (VLC): cada rácio é a forma da imagem, centrada no ecrã (barras pretas no que sobra).
    // A área é sempre calculada aqui (ecrã de 1920×1080); o modo automático da TV não é usado.
    this.canFill = false; // esta TV não recorta a imagem (sem CROPPED_FULL, nem área fora do ecrã)
    this.setAspect = function (mode, vw, vh) {
      if (mode === 'fill') mode = 'original';
      var r = mode === '16:9' ? 16 / 9 : mode === '4:3' ? 4 / 3 : mode === '21:9' ? 21 / 9 : vw && vh ? vw / vh : 16 / 9;
      var rect = [0, 0, 1920, 1080], method = 'PLAYER_DISPLAY_MODE_FULL_SCREEN';
      if (mode !== 'stretch' && mode !== 'fill') {
        var w = 1920, h = Math.round(1920 / r);
        if (h > 1080) { h = 1080; w = Math.round(1080 * r); }
        rect = [Math.round((1920 - w) / 2), Math.round((1080 - h) / 2), w, h];
      }
      try {
        av.setDisplayMethod(method);
      } catch (e) {
        log('rácio ' + mode + ': ' + method + ' não suportado (' + e.message + ')');
        try { av.setDisplayMethod('PLAYER_DISPLAY_MODE_FULL_SCREEN'); } catch (e2) { }
      }
      try { av.setDisplayRect(rect[0], rect[1], rect[2], rect[3]); } catch (e) { log('rácio ' + mode + ': ' + e.message); }
      log('rácio ' + mode + ': ' + rect.join(',') + (vw ? ' (vídeo ' + vw + '×' + vh + ')' : ''));
    };
    this.suspend = function () { try { av.suspend(); } catch (e) { } };
    this.restore = function () { try { av.restore(); } catch (e) { } };
    this.close = function () { try { av.stop(); } catch (e) { } try { av.close(); } catch (e) { } };
    this.started = function () { return started; };
  }

  // <video> (browser do PC, para testar o ecrã)
  function HtmlEngine(ev) {
    var v = document.createElement('video');
    v.className = 'html-video';
    $('stage').innerHTML = '';
    $('stage').appendChild(v);
    var readyDone = false;
    v.addEventListener('playing', function () { ev.buffering(false); if (!readyDone) { readyDone = true; ev.ready(); } });
    v.addEventListener('waiting', function () { ev.buffering(true); });
    v.addEventListener('ended', function () { ev.ended(); });
    v.addEventListener('error', function () { ev.error('Não foi possível abrir o vídeo.'); });
    this.name = 'html';
    this.open = function (path, start) {
      readyDone = false;
      v.src = path;
      if (start > 0) v.addEventListener('loadedmetadata', function () { try { v.currentTime = start; } catch (e) { } });
      v.autoplay = true;
      var p = v.play(); if (p && p.catch) p.catch(function () { });
    };
    this.play = function () { var p = v.play(); if (p && p.catch) p.catch(function () { }); };
    this.pause = function () { v.pause(); };
    this.paused = function () { return v.paused; };
    this.time = function () { return v.currentTime || 0; };
    this.duration = function () { return isFinite(v.duration) ? v.duration : 0; };
    this.seek = function (sec, done) { try { v.currentTime = Math.max(0, sec); } catch (e) { } if (done) setTimeout(done, 50); };
    this.audioTracks = function () {
      var out = [];
      if (v.audioTracks) for (var i = 0; i < v.audioTracks.length; i++) out.push({ index: i, lang: v.audioTracks[i].language || null });
      return out;
    };
    this.setAudio = function (track) {
      if (!v.audioTracks) return false;
      for (var i = 0; i < v.audioTracks.length; i++) v.audioTracks[i].enabled = i === track.index;
      return true;
    };
    this.videoSize = function () { return v.videoWidth ? { w: v.videoWidth, h: v.videoHeight } : null; };
    this.textTracks = function () { return []; };
    this.setText = function () { return false; };
    this.setAspect = function (mode) {
      v.style.objectFit = mode === 'fill' ? 'cover' : mode === 'original' ? 'contain' : 'fill';
      v.style.left = mode === '4:3' ? '240px' : '0';
      v.style.width = mode === '4:3' ? '1440px' : '1920px';
      v.style.top = mode === '21:9' ? '129px' : '0';
      v.style.height = mode === '21:9' ? '822px' : '1080px';
    };
    this.suspend = function () { v.pause(); };
    this.restore = function () { };
    this.close = function () { try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { } $('stage').innerHTML = ''; };
    this.started = function () { return readyDone; };
  }

  // Vídeo em partes (a TV não grava ficheiros com mais de 2 GB): um motor por cima do outro que faz das partes
  // um só filme — tempo, duração e saltos contam o filme todo; no fim de uma parte abre a seguinte.
  // parts: [{ path, uri, start, dur }]
  // Dois tipos de partes:
  //  • as do PC (ffmpeg, tempos de cada parte começam em 0);
  //  • as dos downloads feitos pela TV (abs: true): cada parte é um bocado do MKV original, com os tempos do filme
  //    (a parte 3 começa, por exemplo, aos 1:12:00). Não se sabe à partida se o AVPlay conta esses tempos a partir
  //    do 0 do filme ou do início da parte: a 1.ª vez que abre uma parte destas mede e fica a saber (timeMode).
  // Para quem vê, é sempre um só filme: uma barra de tempo, saltos por cima das partes, e na passagem natural de uma
  // parte para a seguinte não aparece o "a carregar" (fica a última imagem até a seguinte começar).
  var timeMode = store.get('partsTimeMode', null); // 'abs' | 'rel' | null (ainda não medido)
  function PartsEngine(Inner, ev, parts, pick) {
    var cur = 0, switching = null, readyOnce = false, total = 0, self = this, quietUntil = 0;
    parts.forEach(function (x) { total = Math.max(total, x.start + x.dur); });
    // tempo da parte k que o AVPlay usa para o instante "sec do filme"
    function base(k) { return parts[k].abs && timeMode === 'abs' ? 0 : parts[k].start; }
    var inner = new Inner({
      ready: function () {
        var sw = switching;
        if (sw && sw.measure) { measure(sw); return; }
        switching = null; quietUntil = 0;
        if (!readyOnce) { readyOnce = true; ev.ready(); }
        else ev.partReady && ev.partReady();
        if (sw && sw.done) sw.done();
      },
      buffering: function (on) { if (on && Date.now() < quietUntil) return; ev.buffering(on); },
      subtitle: function (t, d) { if (ev.subtitle) ev.subtitle(t, d); },
      ended: function () {
        if (cur < parts.length - 1) { log('leitor: parte ' + (cur + 2) + ' de ' + parts.length); openPart(cur + 1, 0, null, true); }
        else ev.ended();
      },
      error: ev.error
    });
    // 1.ª parte "abs" com o modo por saber: abriu no início da parte; vê o tempo que o AVPlay diz e decide
    function measure(sw) {
      var k = cur, tries = 0;
      (function look() {
        var t = inner.time();
        if (t <= 0 && tries++ < 25) { setTimeout(look, 80); return; }
        timeMode = t > parts[k].start * 0.5 ? 'abs' : 'rel';
        store.set('partsTimeMode', timeMode);
        log('leitor: partes de download — tempos ' + (timeMode === 'abs' ? 'do filme' : 'da parte') + ' (AVPlay disse ' + t.toFixed(1) + ' s no início da parte ' + (k + 1) + ')');
        sw.measure = false;
        var finish = function () {
          if (switching !== sw) return; // entretanto pediu-se outro sítio
          switching = null; quietUntil = 0;
          if (!readyOnce) { readyOnce = true; ev.ready(); } else ev.partReady && ev.partReady();
          if (sw.done) sw.done();
        };
        // agora já se sabe como o AVPlay conta o tempo: salta para onde se queria
        if (sw.target - parts[k].start > 0.5) inner.seek(sw.target - base(k), finish);
        else finish();
      })();
    }
    function partAt(sec) {
      for (var i = parts.length - 1; i > 0; i--) if (sec >= parts[i].start - 0.05) return i;
      return 0;
    }
    // natural: passagem no fim de uma parte (sem "a carregar" durante ~2 s)
    function openPart(k, offset, done, natural) {
      cur = k;
      var unknown = parts[k].abs && !timeMode && parts[k].start > 0;
      switching = { target: parts[k].start + offset, done: done, measure: unknown };
      quietUntil = natural ? Date.now() + 2000 : 0;
      if (!natural) ev.buffering(true);
      // modo por saber: abre no início da parte (sem salto), mede, e só depois salta para onde se quer
      inner.open(pick(parts[k]), unknown ? 0 : offset + parts[k].start - base(k));
    }
    this.name = inner.name + ' · ' + parts.length + ' partes';
    this.open = function (path, start) { var k = partAt(start || 0); openPart(k, Math.max(0, (start || 0) - parts[k].start), null); };
    this.play = function () { inner.play(); };
    this.pause = function () { inner.pause(); };
    this.paused = function () { return inner.paused(); };
    this.time = function () { return switching ? switching.target : base(cur) + inner.time(); };
    this.duration = function () { return total; };
    this.seek = function (sec, done) {
      sec = Math.max(0, Math.min(sec, total - 1));
      var k = partAt(sec);
      if (k === cur && !switching) inner.seek(sec - base(k), done);
      else openPart(k, sec - parts[k].start, done);
    };
    this.audioTracks = function () { return inner.audioTracks(); };
    this.textTracks = function () { return inner.textTracks(); };
    this.setText = function (t) { return inner.setText(t); };
    this.setAudio = function (t) { return inner.setAudio(t); };
    this.videoSize = function () { return inner.videoSize(); };
    this.setAspect = function (m, w, h) { inner.setAspect(m, w, h); };
    this.canFill = inner.canFill;
    this.suspend = function () { inner.suspend(); };
    this.restore = function () { inner.restore(); };
    this.close = function () { inner.close(); };
    this.started = function () { return readyOnce && !switching && inner.started(); };
    this.part = function () { return cur; };
  }

  function hasAvPlay() { try { return !!(window.webapis && webapis.avplay); } catch (e) { return false; } }

  // ================= legendas (.srt) =================

  function parseSrt(text) {
    var cues = [], blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/);
    var rx = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;
    function t(m, g) { return (+m[g]) * 3600 + (+m[g + 1]) * 60 + (+m[g + 2]) + (+(m[g + 3] + '00').slice(0, 3)) / 1000; }
    for (var i = 0; i < blocks.length; i++) {
      var lines = blocks[i].split('\n'), j = 0;
      while (j < lines.length && !rx.test(lines[j])) j++;
      if (j >= lines.length) continue;
      var m = rx.exec(lines[j]);
      var body = lines.slice(j + 1).join('\n').trim();
      if (body) cues.push({ s: t(m, 1), e: t(m, 5), html: cueHtml(body), top: /\{\\an[789]\}/.test(body) });
    }
    cues.sort(function (a, b) { return a.s - b.s; });
    return cues;
  }
  // só <i>, <b>, <u> (o resto — <font>, {\an8}… — sai)
  function cueHtml(s) {
    s = s.replace(/\{\\[^}]*\}/g, '').replace(/<(?!\/?[ibu]>)[^>]*>/gi, '');
    s = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    s = s.replace(/&lt;(\/?[ibu])&gt;/gi, '<$1>');
    return s.replace(/\n/g, '<br>');
  }

  function readText(path, server, url, cb) {
    var done = false;
    function finish(t) { if (!done) { done = true; cb(t); } }
    function viaHttp() {
      if (!server) { finish(null); return; }
      var x = new XMLHttpRequest();
      x.open('GET', url, true);
      x.timeout = 8000;
      x.onload = function () { finish(x.status === 200 ? x.responseText : null); };
      x.onerror = x.ontimeout = function () { finish(null); };
      try { x.send(); } catch (e) { finish(null); }
    }
    if (!path || !window.tizen) { viaHttp(); return; }
    try {
      tizen.filesystem.resolve(path, function (f) {
        try {
          f.readAsText(function (t) {
            // .srt em Windows-1252 (comum nos que vêm com os filmes): em UTF-8 dá "�" — lê em Latin-1
            if (t.indexOf('\uFFFD') < 0) { finish(t); return; }
            try { f.readAsText(function (t2) { finish(t2); }, function () { finish(t); }, 'ISO-8859-1'); } catch (e) { finish(t); }
          }, function () { viaHttp(); }, 'UTF-8');
        } catch (e) { viaHttp(); }
      }, function () { viaHttp(); }, 'r');
    } catch (e) { viaHttp(); }
  }

  // ================= leitor =================

  var P = null;          // estado do vídeo aberto
  var eng = null;
  var timers = [];
  var focus = 'play';    // 'bar' | botões
  var BUTTONS = ['back', 'play', 'fwd', 'stop', 'mute', 'subs', 'sync', 'audio', 'aspect'];
  var controlsVisible = true, hideTimer = null, HIDE_MS = 3000;
  var showRemaining = false;   // duração ou tempo que falta (como clicar na duração no TV Player)

  // ---------- volume (o da TV, como o TV Player quando transmite) ----------
  var audioCtl = null;
  try { audioCtl = window.tizen && tizen.tvaudiocontrol ? tizen.tvaudiocontrol : null; } catch (e) { }
  var htmlVolume = 80, volumeBeforeMute = 50;
  function getVolume() {
    try { if (audioCtl) return audioCtl.isMute() ? 0 : audioCtl.getVolume(); } catch (e) { }
    return htmlVolume;
  }
  function setVolume(v) {
    v = Math.max(0, Math.min(100, Math.round(v)));
    try {
      if (audioCtl) { if (v > 0) { audioCtl.setMute(false); audioCtl.setVolume(v); } else audioCtl.setMute(true); }
    } catch (e) { log('volume: ' + e.message); }
    htmlVolume = v;
    var vid = document.querySelector('.html-video'); if (vid) vid.volume = v / 100;
    updateVolume();
  }
  function toggleMute() {
    var v = getVolume();
    if (v > 0) { volumeBeforeMute = v; setVolume(0); } else setVolume(Math.max(5, volumeBeforeMute));
  }
  // as teclas de volume do comando mudam o volume da TV: a barra acompanha
  try { if (audioCtl) audioCtl.setVolumeChangeListener(function () { if (P) { updateVolume(); showControls(); } }); } catch (e) { }
  function updateVolume() {
    var v = getVolume();
    $('btn-mute').innerHTML = v === 0 ? ICON.vol0 : v < 35 ? ICON.vol1 : v < 70 ? ICON.vol2 : ICON.vol3;
    $('pVolFill').style.width = v + '%';
    $('pVolKnob').style.left = v + '%';
    $('pVolText').textContent = v;
  }
  var menu = null;       // { kind, items, index }
  var pendingSeek = null, seekCommitTimer = null, seekBusy = false, lastSeekKey = 0, seekStreak = 0;

  // como no TV Player: sempre h:mm:ss
  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    return h + ':' + (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function esc(s) { return String(s || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function base(l) { return l ? String(l).toLowerCase().slice(0, 2) : ''; }
  // língua de uma faixa como a TV a diz ("eng", "por", "po"…) → código e nome em português
  function trackLang(code) {
    var L = window.MysamsungLangs, c = String(code || '').toLowerCase();
    if (!c || c === 'und' || c === 'unknown') return null;
    if (c === 'po') return 'pl'; // a TV corta "pol" em "po"
    return (L && L.fromTag(c)) || c.slice(0, 2);
  }
  function trackLangName(code) { var L = window.MysamsungLangs, l = trackLang(code); return l ? (L ? L.name(l) : l.toUpperCase()) : ''; }
  // variantes com região que vale a pena distinguir (como o TV Player): pt-BR, es-419, fr-CA, zh…
  var REGION = { 'pt-br': 'Brasil', 'es-419': 'América Latina', 'es-mx': 'México', 'fr-ca': 'Canadá', 'en-gb': 'Reino Unido', 'zh-hant': 'Tradicional', 'zh-hans': 'Simplificado', 'zh-tw': 'Taiwan', 'zh-hk': 'Hong Kong' };
  function langTitle(code) {
    var n = trackLangName(code), r = REGION[String(code || '').toLowerCase()];
    return n && r ? n + ' (' + r + ')' : n;
  }
  function chText(ch) { ch = +ch; return ch === 6 ? '5.1' : ch === 8 ? '7.1' : ch === 2 ? 'Estéreo' : ch === 1 ? 'Mono' : ''; }
  var CODEC = { A_AC3: 'AC3', A_EAC3: 'EAC3', A_DTS: 'DTS', A_AAC: 'AAC', A_OPUS: 'Opus', A_VORBIS: 'Vorbis', A_FLAC: 'FLAC', A_TRUEHD: 'TrueHD', A_MPEG_L3: 'MP3',
                'S_TEXT/UTF8': 'SRT', 'S_TEXT/ASS': 'ASS', 'S_TEXT/SSA': 'SSA', 'S_TEXT/WEBVTT': 'WebVTT', S_ASS: 'ASS', S_SSA: 'SSA' };
  function codecText(c) { c = String(c || ''); return CODEC[c] || CODEC[c.split('/')[0]] || c.replace(/^[AS]_/, ''); }
  function join() { return Array.prototype.filter.call(arguments, function (x) { return x; }).join(' · '); }

  // faixas do cabeçalho do MKV (Mkv.read): as de áudio e as de legendas de texto, pela ordem do ficheiro
  function mkvTracks(type) {
    if (!P || !P.mkv) return null;
    return P.mkv.filter(function (t) { return t.type === type && (type !== 'subtitle' || /^S_(TEXT|ASS|SSA)/.test(t.codec)); });
  }

  // como no TV Player: o título até ao ano (ou SxxEyy), sem o lixo de release
  function cleanTitle(name) {
    var s = String(name || '').replace(/[._]/g, ' ');
    var m = /^(.*?\b(19|20)\d{2}\b|.*?\bS\d{2}E\d{2}\b)/i.exec(s);
    return (m ? m[0] : s).replace(/\(/g, '').trim();
  }

  /**
   * opts: { link, file: {path, uri, subs:[{n,path}], parts:[{path,uri,start,dur}]}, startAt, server, log, onProgress(t,dur), onClose(t,dur,ended),
   *         titlePrefix (ex.: "⟳ Loop 2 de 5 · "), stopCloses (■ fecha o leitor — termina o loop) }
   */
  function open(opts) {
    if (P) close(true);
    log = opts.log || log;
    var l = opts.link;
    P = {
      opts: opts, link: l, id: l.id, dur: l.durationSec || 0, time: opts.startAt || 0, ended: false, error: false,
      subOptions: [], sub: null, cues: [], subIdx: -1, subHtml: '', delay: 0,
      audioList: [], audio: null, engineAudio: [], aspect: 'original', size: null, ready: false
    };
    document.body.className = 'in-player';
    $('player').className = 'player';
    $('playerMsg').className = 'player-msg hidden';
    $('spinner').className = 'spinner';
    $('pTitle').textContent = (opts.titlePrefix || '') + cleanTitle(l.title);
    $('pSubs').innerHTML = '';
    $('pSubs').className = 'psubs size-' + (prefs.subSize || 'm');
    closeMenu();
    focus = 'play';
    paintFocus();
    buildTrackChoices();
    updateInfo();
    updateTime();
    showControls();

    var ev = {
      ready: function () {
        if (!P) return;
        P.ready = true;
        $('spinner').className = 'spinner hidden';
        var d = eng.duration(); if (d > 0) P.dur = d;
        var vs = eng.videoSize(); if (vs && vs.w) P.size = vs;
        // vídeos sem a análise do PC (pasta Movies): o tamanho da imagem, como diz a TV
        if (!P.link.videoInfo && vs && vs.w) P.videoInfo = vs.w + '×' + vs.h;
        applyAudio(true);
        addEngineSubs();
        applyAspect();
        updatePlayIcon();
        log('leitor: ' + eng.name + ' · ' + fmt(P.dur) + ' · áudio ' + P.engineAudio.length + ' faixas (' +
            P.engineAudio.map(function (a) { return a.lang || '?'; }).join(',') + ') · legendas ' + P.subOptions.length);
      },
      // vídeo em partes: abriu a parte seguinte — mantém a faixa de áudio e o rácio escolhidos
      partReady: function () {
        if (!P) return;
        $('spinner').className = 'spinner hidden';
        applyAudio(true);
        // legendas de dentro do ficheiro: a parte nova tem as mesmas faixas (mesmo cabeçalho) — volta a escolher a mesma
        // (as .srt não precisam: seguem o tempo do filme inteiro)
        if (P.sub && P.sub.engine) eng.setText(P.sub.engine); else eng.setText(null);
        P.engineText = null;
        applyAspect();
        updatePlayIcon();
      },
      buffering: function (on) { if (P) $('spinner').className = on ? 'spinner' : 'spinner hidden'; },
      // texto das legendas de dentro do ficheiro (a TV diz o texto e quanto tempo fica)
      subtitle: function (text, ms) {
        if (!P || !P.sub || !P.sub.engine) return;
        // legendas de dentro do ficheiro: a TV manda cada fala na hora dela. Guarda-se como uma fala do .srt (início =
        // tempo do filme agora, fim = início + duração) e desenha-se pelo mesmo relógio, com o atraso: o − / + mexe
        // logo também nestas. Mais cedo (−) só antecipa falas já recebidas (as novas chegam na hora delas).
        if (!text) return;
        var at = eng && eng.started() ? eng.time() : P.time;
        var c = { s: at, e: at + (ms || 3000) / 1000, html: cueHtml(text.replace(/\\N/g, '\n')), top: /\{\\an[789]\}/.test(text) };
        var cs = P.cues, j = cs.length;
        // a mesma fala outra vez (depois de voltar atrás): não repete
        for (var q = 0; q < cs.length; q++) if (Math.abs(cs[q].s - c.s) < 0.5 && cs[q].html === c.html) return;
        while (j > 0 && cs[j - 1].s > c.s) j--;
        cs.splice(j, 0, c);
        renderSubs(true);
      },
      ended: function () { if (!P) return; P.ended = true; close(); },
      error: function (msg) {
        if (!P) return;
        P.error = true;
        $('spinner').className = 'spinner hidden';
        $('playerMsg').innerHTML = msg + '<br><b>Voltar</b> sai';
        $('playerMsg').className = 'player-msg';
        showControls();
      }
    };
    var f = opts.file || {}, av = hasAvPlay();
    if (av) $('player').className = 'player av';
    var Engine = av ? AvEngine : HtmlEngine;
    if (f.parts && f.parts.length > 1) {
      eng = new PartsEngine(Engine, ev, f.parts, function (x) { return av ? (x.path || x.uri) : (x.uri || x.path); });
      eng.open(null, P.time);
    } else {
      eng = new Engine(ev);
      eng.open(av ? (f.path || f.uri) : (f.uri || f.path), P.time);
    }
    loadSubtitle();
    updateVolume();
    // vídeos sem a análise do PC (pasta Movies): línguas e nomes das faixas a partir do cabeçalho do MKV
    if (!(l.subs && l.subs.some(function (o) { return o.group === 'embedded'; })) && window.Mkv && f.path) {
      var openId = P.id;
      Mkv.read(f.path, function (t) {
        if (!P || P.id !== openId || !t) return;
        P.mkv = t;
        log('cabeçalho MKV: ' + t.filter(function (x) { return x.type !== 'video'; }).map(function (x) { return x.type.charAt(0) + ':' + x.lang + (x.forced ? '!' : ''); }).join(' '));
        // rácio real da imagem (filmes anamórficos: a largura de exibição difere da dos píxeis)
        var v = t.filter(function (x) { return x.type === 'video'; })[0];
        if (v && v.dispW && v.dispH) P.dar = { w: v.dispW, h: v.dispH };
        if (P.ready) { applyAudio(false); addEngineSubs(); if (P.dar) applyAspect(); }
      });
    }
    // avisos de abertura, como no TV Player
    var matched = P.subOptions.filter(function (o) { return o.group === 'file'; });
    if (P.time > 0) toast('A continuar em ' + fmt(P.time) + '  ·  \u25CF vermelho volta ao início');
    else if (matched.length) toast(matched.length === 1 ? 'Legendas encontradas: ' + codeOf(matched[0]) : matched.length + ' legendas encontradas — escolhe em  ⧉ Legendas');

    var lastSave = 0;
    timers.push(setInterval(function () {
      if (!P || !eng || !eng.started()) return;
      if (!seekBusy && pendingSeek === null) P.time = eng.time();
      renderSubs();
    }, 100));
    timers.push(setInterval(function () {
      if (!P) return;
      updateTime();
      updatePlayIcon();
      if (Date.now() - lastSave > 5000 && P.ready) { lastSave = Date.now(); opts.onProgress && opts.onProgress(P.time, P.dur); }
    }, 500));
  }

  function close(silent) {
    if (!P) return;
    var p = P;
    timers.forEach(clearInterval); timers = [];
    clearTimeout(hideTimer); clearTimeout(seekCommitTimer);
    pendingSeek = null; seekBusy = false;
    var t = eng && eng.started() ? eng.time() || p.time : p.time;
    try { eng.close(); } catch (e) { }
    eng = null;
    P = null;
    closeMenu();
    $('stage').innerHTML = '';
    $('pSubs').innerHTML = '';
    $('player').className = 'player hidden';
    document.body.className = '';
    if (p.opts.onClose) p.opts.onClose(t, p.dur, p.ended, silent);
  }

  // ---------- faixas: escolha automática (mesmas regras do TV Player) ----------
  function buildTrackChoices() {
    var l = P.link;
    var subs = (l.subs || []).slice(), have = {};
    var fsubs = (P.opts.file && P.opts.file.subs) || [];
    for (var i = 0; i < fsubs.length; i++) have[fsubs[i].n] = fsubs[i].path;
    P.subOptions = subs.map(function (s) { s.path = have[s.n] || null; return s; });
    P.audioList = (l.audio || []).slice();
    var saved = store.get('tracks', {})[P.id];
    P.sub = null;
    if (saved && saved.sub !== undefined) {
      for (var j = 0; j < P.subOptions.length; j++) if (P.subOptions[j].n === saved.sub) P.sub = P.subOptions[j];
    } else P.sub = defaultSub();
    P.audio = saved && saved.audio !== undefined ? saved.audio : defaultAudio();
    P.savedAudio = !!(saved && saved.audio !== undefined);
    P.savedSub = saved && saved.sub !== undefined ? saved.sub : undefined;
    P.delay = (saved && saved.delay) || 0;
  }
  function defaultSub() {
    var pref = prefs.subLang;
    if (!pref) return null;
    var best = null, bestScore = -1;
    P.subOptions.forEach(function (o) {
      if (!o.lang || o.forced) return;
      var score = (o.lang === pref ? 20 : base(o.lang) === base(pref) ? 10 : 0);
      if (score < 10) return;
      if (o.region && o.region.indexOf('-') > 0) score -= o.region === 'pt-pt' ? 0 : 3; // pt-PT antes de pt-BR
      score += o.group === 'file' ? 15 : 0; // os .srt ao lado do filme ganham às faixas embutidas
      if (score > bestScore) { best = o; bestScore = score; }
    });
    return best;
  }
  // áudio por omissão: sempre inglês (se o filme tiver); senão a faixa principal do ficheiro.
  // Uma escolha feita num filme fica guardada para esse filme (rememberTracks).
  var DEFAULT_AUDIO = 'en';
  function defaultAudio() {
    var a = P.audioList;
    if (!a.length) return 0;
    for (var i = 0; i < a.length; i++) if (a[i].lang && base(a[i].lang) === DEFAULT_AUDIO) return i;
    for (var j = 0; j < a.length; j++) if (a[j].default) return j;
    return 0;
  }
  function rememberTracks() {
    var all = store.get('tracks', {});
    all[P.id] = { sub: P.sub ? P.sub.n : -1, audio: P.audio, delay: P.delay };
    var keys = Object.keys(all); if (keys.length > 200) delete all[keys[0]];
    store.set('tracks', all);
  }

  function applyAudio(first) {
    if (!P || !eng) return;
    P.engineAudio = eng.audioTracks();
    // ficheiros antigos (sem a lista do PC): nomes a partir do que a TV lê
    if ((!P.audioList.length || P.audioFromTv) && P.engineAudio.length > 0) {
      // sem a lista do PC: nomes do cabeçalho do MKV (língua, título, codec) ou, sem ele, do que a TV diz
      var mk = mkvTracks('audio');
      if (mk && mk.length !== P.engineAudio.length) mk = null;
      P.audioFromTv = true;
      P.audioList = P.engineAudio.map(function (a, i) {
        var m = mk && mk[i];
        if (m) return { lang: trackLang(m.lang), region: String(m.lang || '').toLowerCase(), name: langTitle(m.lang) || 'Faixa ' + (i + 1), detail: join(m.name, codecText(m.codec), chText(m.channels)) };
        return { lang: trackLang(a.lang), region: String(a.lang || '').toLowerCase(), name: trackLangName(a.lang) || 'Faixa ' + (i + 1), detail: join(String(a.codec || '').toUpperCase(), chText(a.channels)) };
      });
      // sem escolha guardada: a língua preferida (como o TV Player)
      if (!P.savedAudio) P.audio = defaultAudio();
    }
    var t = P.engineAudio[P.audio];
    if (!t || P.engineAudio.length < 2) { updateInfo(); return; }
    if (!eng.setAudio(t) && first) setTimeout(function () { if (P) eng.setAudio(t); }, 1500);
    updateInfo();
  }

  // Legendas que só a TV vê (faixas de texto do MKV, sem a lista do PC): entram em "DENTRO DO FICHEIRO"
  function addEngineSubs() {
    if (!P || !eng || P.link.subs && P.link.subs.some(function (o) { return o.group === 'embedded'; })) return;
    var tt = eng.textTracks();
    if (!tt.length) return;
    // a TV não diz a língua das legendas: vem do cabeçalho do MKV (mesma ordem)
    var mk = mkvTracks('subtitle');
    if (mk && mk.length !== tt.length) { log('legendas: a TV tem ' + tt.length + ' faixas, o ficheiro ' + mk.length); mk = mk.length > tt.length ? mk.slice(0, tt.length) : null; }
    // (pode correr duas vezes: sem e depois com o cabeçalho) — mantém a escolha que já estava
    var curN = P.sub && P.sub.engine ? P.sub.n : null;
    P.subOptions = P.subOptions.filter(function (o) { return !o.engine; });
    tt.forEach(function (t, i) {
      var m = mk && mk[i], code = m ? m.lang : t.lang, forced = !!(m && (m.forced || /forced|forçad/i.test(m.name)));
      var extra = m && m.name && !/^(forced|regular)$/i.test(m.name) ? m.name : '';
      P.subOptions.push({ n: 'e' + t.index, lang: trackLang(code), region: String(code || '').toLowerCase(), forced: forced,
                          name: (langTitle(code) || 'Legendas ' + (i + 1)) + (forced ? ' (forçadas)' : ''),
                          detail: join(extra, forced ? 'só as falas noutras línguas' : '', m ? codecText(m.codec) : '', 'dentro do ficheiro'),
                          group: 'embedded', engine: t });
    });
    var want = curN !== null ? curN : P.savedSub;
    if (want !== undefined && want !== null) {
      for (var j = 0; j < P.subOptions.length; j++) if (P.subOptions[j].n === want) P.sub = P.subOptions[j];
    } else if (!P.sub && !P.subChosen) P.sub = defaultSub();
    if (P.sub && P.sub.engine) loadSubtitle(); else eng.setText(null);
    updateInfo();
  }

  function applyAspect() {
    if (!eng) return;
    var s = P.dar || P.size || (P.link.width ? { w: P.link.width, h: P.link.height } : null);
    eng.setAspect(P.aspect, s && s.w, s && s.h);
    $('btn-aspect').className = 'pbtn' + (P.aspect !== 'original' ? ' on' : '') + (focus === 'aspect' && controlsVisible ? ' focus' : '');
  }

  function loadSubtitle() {
    P.cues = []; P.subIdx = -1; P.engineText = null; renderSubs(true);
    var o = P.sub, id = P.id;
    if (eng && eng.started()) eng.setText(o && o.engine ? o.engine : null);
    if (!o || o.engine) { updateInfo(); return; }
    var url = P.opts.server ? P.opts.server + '/files/' + id + '.s' + o.n + '.srt' : null;
    readText(o.path, P.opts.server, url, function (text) {
      if (!P || P.id !== id || P.sub !== o) return;
      P.cues = parseSrt(text);
      if (!P.cues.length) { toast('Não foi possível ler estas legendas.'); log('legendas ' + id + '.s' + o.n + ': vazias (' + o.path + ')'); }
      renderSubs(true);
    });
    updateInfo();
  }

  function renderSubs(force) {
    if (!P) return;
    var t = P.time - P.delay, cues = P.cues, html = '', top = false;
    if (cues.length) {
      // procura binária da última fala que começou
      var lo = 0, hi = cues.length - 1, k = -1;
      while (lo <= hi) { var mid = (lo + hi) >> 1; if (cues[mid].s <= t) { k = mid; lo = mid + 1; } else hi = mid - 1; }
      var parts = [];
      for (var i = Math.max(0, k - 3); i <= k; i++) if (cues[i].s <= t && cues[i].e > t) { parts.push(cues[i].html); top = top || cues[i].top; }
      html = parts.join('<br>');
    }
    if (!force && html === P.subHtml) return;
    P.subHtml = html;
    var el = $('pSubs');
    el.innerHTML = html ? '<span>' + html + '</span>' : '';
    el.className = 'psubs size-' + (prefs.subSize || 'm') + (top ? ' top' : '') + (controlsVisible ? ' raised' : '');
  }

  // ---------- informação e tempo ----------
  // legendas e áudio: nome da língua + código do país (ISO 3166-1, 2 letras): "Português BR", "Inglês US", "Francês CA".
  // País: o da etiqueta quando a tem (pt-BR, en-US); senão o da língua (pt → PT, en → GB). es-419 (América Latina) → 419
  var COUNTRY = { pt: 'PT', en: 'GB', es: 'ES', fr: 'FR', de: 'DE', it: 'IT', pl: 'PL', nl: 'NL', ru: 'RU', ja: 'JP', ko: 'KR', zh: 'CN',
                  ar: 'SA', tr: 'TR', sv: 'SE', da: 'DK', no: 'NO', nb: 'NO', nn: 'NO', fi: 'FI', cs: 'CZ', hu: 'HU', ro: 'RO', el: 'GR',
                  he: 'IL', uk: 'UA', hi: 'IN', th: 'TH', vi: 'VN', id: 'ID', ms: 'MY', bg: 'BG', hr: 'HR', sr: 'RS', sk: 'SK', sl: 'SI',
                  et: 'EE', lv: 'LV', lt: 'LT', is: 'IS', ca: 'ES', eu: 'ES', gl: 'ES', fa: 'IR', ta: 'IN', te: 'IN', bn: 'BD', fil: 'PH', tl: 'PH' };
  function countryOf(o) {
    var raw = String(o.region || o.lang || '').toLowerCase(), p = raw.split(/[-_.]/);
    if (p.length > 1) {
      var r = p[p.length > 2 && p[1].length === 4 ? 2 : 1] || '';
      if (/^[a-z]{2}$/.test(r)) return r.toUpperCase();
      if (r === '419') return '419';
      if (p[1] === 'hant') return 'TW';
      if (p[1] === 'hans') return 'CN';
    }
    var l = trackLang(o.lang || raw);
    if (!l) return '';
    l = String(l).toLowerCase();
    return COUNTRY[l] || COUNTRY[l.slice(0, 2)] || l.slice(0, 2).toUpperCase();
  }
  function codeOf(o) {
    if (!o) return '';
    var name = trackLangName(o.lang || o.region), c = countryOf(o);
    if (!name) return o.name || '?';
    return name + (c ? ' ' + c : '') + (o.forced ? ' (forçadas)' : '');
  }
  function trackName(list, i) { var a = list[i]; return a ? codeOf(a) : ''; }
  function updateInfo() {
    if (!P) return;
    var parts = [];
    if (P.link.videoInfo || P.videoInfo) parts.push(P.link.videoInfo || P.videoInfo);
    if (P.audioList.length) parts.push('Áudio: ' + trackName(P.audioList, P.audio));
    var cur = P.audioList[P.audio], code = cur && cur.lang ? String(cur.lang).slice(0, 2).toUpperCase() : '';
    $('pAudioLang').textContent = code;
    parts.push(P.sub ? 'Legendas: ' + codeOf(P.sub) + (P.delay ? ' (' + delayText(P.delay) + ')' : '') : 'Sem legendas');
    $('pInfo').textContent = parts.join('   ·   ');
    $('btn-subs').className = 'pbtn' + (P.sub ? ' on' : '') + (focus === 'subs' && controlsVisible ? ' focus' : '');
  }

  function updateTime() {
    if (!P) return;
    var t = pendingSeek !== null ? pendingSeek : P.time, d = P.dur;
    var p = d ? Math.min(1, Math.max(0, t / d)) : 0;
    $('pFill').style.width = (p * 100) + '%';
    $('pKnob').style.left = (p * 100) + '%';
    $('pTime').textContent = fmt(t);
    $('pDur').textContent = showRemaining ? '−' + fmt(Math.max(0, d - t)) : fmt(d);
    var b = $('pBubble');
    if (pendingSeek !== null) { b.textContent = fmt(pendingSeek); b.style.left = (p * 100) + '%'; b.className = 'pbubble'; }
    else b.className = 'pbubble hidden';
  }
  function updatePlayIcon(want) {
    if (!P || !eng) return;
    // want: o que se acabou de pedir (▶/❚❚ muda logo); o estado do leitor só manda depois de ele ter tempo de mudar
    if (want !== undefined) P.iconHold = Date.now() + 1000;
    else if (P.iconHold && Date.now() < P.iconHold) return;
    var playing = want !== undefined ? want : eng.started() && !eng.paused();
    var html = playing ? ICON.pause : ICON.play;
    if ($('btn-play').getAttribute('data-i') !== (playing ? 'p' : 'l')) { $('btn-play').innerHTML = html; $('btn-play').setAttribute('data-i', playing ? 'p' : 'l'); }
  }

  // ---------- controlos ----------
  function showControls() {
    controlsVisible = true;
    $('pControls').className = 'pcontrols';
    paintFocus();
    renderSubs(true);
    scheduleHide();
  }
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function () {
      if (!P) return;
      if (eng && eng.started() && !eng.paused() && !P.error && !menu && pendingSeek === null) hideControls(); else scheduleHide();
    }, HIDE_MS);
  }
  function hideControls() {
    controlsVisible = false;
    $('pControls').className = 'pcontrols faded';
    renderSubs(true);
  }
  function paintFocus() {
    BUTTONS.forEach(function (b) {
      var el = $('btn-' + b), f = focus === b && controlsVisible && !menu ? ' focus' : '';
      var on = (b === 'subs' && P && P.sub) || (b === 'sync' && P && P.delay) || (b === 'aspect' && P && P.aspect !== 'original');
      el.className = 'pbtn' + (b === 'play' ? ' big' : '') + (b === 'stop' ? ' gap' : '') + (b === 'mute' ? ' gap2' : '') + (on ? ' on' : '') + f;
    });
    $('pBar').className = 'pbar' + (focus === 'bar' && controlsVisible && !menu ? ' focus' : '');
  }

  function flash(icon) {
    var f = $('pFlash');
    f.innerHTML = ICON[icon];
    f.className = 'pflash';
    clearTimeout(flash.t);
    flash.t = setTimeout(function () { f.className = 'pflash out'; }, 350);
  }
  var toastTimer = null;
  function toast(text) {
    var t = $('pToast');
    t.textContent = text;
    t.className = 'ptoast';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'ptoast hidden'; }, 3500);
  }

  function togglePlay() {
    if (!P || !eng || !eng.started()) return;
    if (eng.paused()) { eng.play(); flash('play'); updatePlayIcon(true); } else { eng.pause(); flash('pause'); updatePlayIcon(false); }
    showControls();
  }

  // Avançar/recuar: as teclas acumulam (cada vez mais depressa se a tecla ficar carregada)
  // e só se salta quando se larga — o AVPlay não gosta de muitos saltos seguidos.
  function seekBy(delta) {
    if (!P || !P.dur) return;
    var now = Date.now();
    seekStreak = now - lastSeekKey < 450 ? seekStreak + 1 : 0;
    lastSeekKey = now;
    var step = Math.abs(delta) * (seekStreak > 20 ? 6 : seekStreak > 8 ? 3 : 1);
    var from = pendingSeek !== null ? pendingSeek : P.time;
    pendingSeek = Math.max(0, Math.min(P.dur - 2, from + (delta < 0 ? -step : step)));
    flash(delta < 0 ? 'back' : 'fwd');
    updateTime();
    showControls();
    clearTimeout(seekCommitTimer);
    seekCommitTimer = setTimeout(commitSeek, 650);
  }
  function seekTo(t) {
    pendingSeek = Math.max(0, Math.min(P.dur ? P.dur - 2 : t, t));
    commitSeek();
  }
  function commitSeek() {
    if (!P || pendingSeek === null) return;
    if (seekBusy) { seekCommitTimer = setTimeout(commitSeek, 200); return; }
    var target = pendingSeek;
    seekBusy = true;
    $('spinner').className = 'spinner';
    eng.seek(target, function () {
      seekBusy = false;
      if (!P) return;
      P.time = target;
      if (pendingSeek === target) pendingSeek = null;
      $('spinner').className = 'spinner hidden';
      renderSubs(true);
      updateTime();
    });
  }

  // "Parar" como no TV Player: volta ao início e fica em pausa (Voltar sai do leitor)
  function stop() {
    if (P && P.opts.stopCloses) { close(); return; }
    if (!P || !eng || !eng.started()) return;
    if (P.opts.onProgress) P.opts.onProgress(0, P.dur);
    if (!eng.paused()) eng.pause();
    seekTo(0);
    updatePlayIcon(false);
    showControls();
  }

  function activate(b) {
    if (b === 'play') togglePlay();
    else if (b === 'back') seekBy(-10);
    else if (b === 'fwd') seekBy(10);
    else if (b === 'stop') stop();
    else if (b === 'mute') toggleMute();
    else if (b === 'subs') openMenu('subs');
    else if (b === 'sync') openSync();
    else if (b === 'audio') openMenu('audio');
    else if (b === 'aspect') openMenu('aspect');
  }

  // ---------- menus ----------
  function openMenu(kind) {
    var items = [], sel = 0;
    function opt(title, detail, selected, onSelect) {
      if (selected) sel = items.length;
      items.push({ type: 'opt', title: title, detail: detail, selected: selected, onSelect: onSelect });
    }
    function label(t) { items.push({ type: 'label', title: t }); }
    var head;
    if (kind === 'subs') {
      head = 'LEGENDAS';
      opt('Desligadas', null, !P.sub, function () { selectSub(null); });
      var groups = [['ENCONTRADAS PARA ESTE FILME', 'file'], ['DENTRO DO FICHEIRO', 'embedded']];
      groups.forEach(function (g) {
        var list = P.subOptions.filter(function (o) { return o.group === g[1]; });
        if (!list.length) return;
        label(g[0]);
        list.forEach(function (o) { opt(codeOf(o), null, P.sub === o, function () { selectSub(o); }); });
      });
    } else if (kind === 'audio') {
      head = 'IDIOMA DO ÁUDIO';
      if (!P.audioList.length) items.push({ type: 'empty', title: 'Sem faixas de áudio' });
      P.audioList.forEach(function (a, i) { opt(codeOf(a), null, P.audio === i, function () { selectAudio(i); }); });
    } else {
      head = 'RÁCIO DA IMAGEM';
      ASPECTS.forEach(function (a) { if (a.id === 'fill' && eng && eng.canFill === false) return; opt(a.title, a.detail, P.aspect === a.id, function () { selectAspect(a.id); }); });
    }
    if (items[sel].type !== 'opt') sel = firstSelectable(items);
    menu = { kind: kind, items: items, index: sel, head: head };
    renderMenu();
    paintFocus();
    showControls();
  }
  function firstSelectable(items) { for (var i = 0; i < items.length; i++) if (items[i].type === 'opt') return i; return 0; }
  // Como os menus do TV Player: caixa por cima do botão (LEGENDAS 360, ÁUDIO 320, RÁCIO 340 — × 1,5 no ecrã da TV)
  var MENU_W = { subs: 504, audio: 444, aspect: 474 };
  function renderMenu() {
    var html = '<div class="plabel head">' + menu.head + '</div><div class="pmenu-view"><div class="pmenu-scroll" id="pMenuScroll">';
    menu.items.forEach(function (it, i) {
      if (it.type === 'label') { html += '<div class="plabel">' + esc(it.title) + '</div>'; return; }
      if (it.type === 'empty') { html += '<div class="pempty">' + esc(it.title) + '</div>'; return; }
      html += '<div class="popt' + (i === menu.index ? ' focus' : '') + (it.selected ? ' chosen' : '') + '" id="mi' + i + '">' +
              '<div class="pcheck">' + (it.selected ? ICON.check : '') + '</div>' +
              '<div class="ptext"><div class="ptitle">' + esc(it.title) + '</div>' +
              (it.detail ? '<div class="pdetail">' + esc(it.detail) + '</div>' : '') + '</div></div>';
    });
    html += '</div></div>';
    var m = $('pMenu'), btn = $('btn-' + menu.kind);
    m.innerHTML = html;
    var w = MENU_W[menu.kind] || 480;
    m.style.width = w + 'px';
    m.className = 'pmenu';
    // por cima do botão, a estender-se para a esquerda (como o Popup do PC: HorizontalOffset −300)
    var r = btn.getBoundingClientRect();
    m.style.left = Math.max(20, Math.min(1920 - w - 20, Math.round(r.left - 432))) + 'px';
    m.style.bottom = Math.round(1080 - r.top + 33) + 'px';
    // manter a opção com foco à vista (lista até 630 px, como o ScrollViewer de 420)
    var el = $('mi' + menu.index), sc = $('pMenuScroll'), view = 630;
    if (el && sc) {
      var y = Math.max(0, el.offsetTop + el.offsetHeight / 2 - view / 2);
      sc.style.transform = 'translateY(' + (-Math.min(y, Math.max(0, sc.scrollHeight - view))) + 'px)';
    }
  }
  // ---------- sincronizar legendas com a voz (em tempo real, com o filme a correr) ----------
  // − legendas mais cedo, + mais tarde, de 0,1 em 0,1 s; vê-se logo no ecrã. Fica guardado para este filme.
  var SYNC_BTNS = ['syncMinus', 'syncReset', 'syncPlus'];
  var SYNC_STEP = 0.1, SYNC_IDLE_MS = 10000, syncTimer = null, syncClickAt = 0, syncEnterAt = 0;
  // sem tocar em nada durante uns segundos, o painel fecha-se sozinho
  function syncIdle() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(function () { if (menu && menu.kind === 'sync') { closeMenu(); scheduleHide(); } }, SYNC_IDLE_MS);
  }
  function delayText(d) { return (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d).toFixed(2).replace(/0$/, '').replace('.', ',') + ' s'; }
  function openSync() {
    if (!P.sub) { toast('Escolhe primeiro as legendas.'); return; }
    menu = { kind: 'sync', items: [], index: 2, last: 2 };
    renderSync();
    syncIdle();
    paintFocus();
    showControls();
  }
  function syncSet(d) {
    P.delay = Math.round(d * 100) / 100;
    rememberTracks();
    renderSubs(true);
    updateInfo();
    if (menu && menu.kind === 'sync') renderSync();
  }
  // 0 = −, 1 = repor (a sincronização original do ficheiro), 2 = +
  function syncDo(i) {
    if (!P || !menu) return;
    menu.index = i;
    if (i !== 1) menu.last = i;
    syncIdle();
    if (i === 1) { syncSet(0); toast('Legendas com a sincronização original'); }
    else syncSet(Math.max(-60, Math.min(60, P.delay + (i === 2 ? 1 : -1) * SYNC_STEP)));
  }
  function renderSync() {
    var m = $('pMenu'), btn = $('btn-sync'), w = 474;
    var embEarly = P.sub && P.sub.engine && P.delay < 0;
    var b = function (i, icon) { return '<div class="psbtn' + (i === 1 ? ' reset' : '') + (menu.index === i ? ' focus' : '') + '" id="' + SYNC_BTNS[i] + '">' + ICON[icon] + '</div>'; };
    m.innerHTML = '<div class="plabel head">SINCRONIZAR LEGENDAS</div>' +
      '<div class="psval">' + (P.delay ? delayText(P.delay) : '0 s · original') + '</div>' +
      '<div class="psync">' + b(0, 'minus') + b(1, 'reset') + b(2, 'plus') + '</div>' +
      '<div class="pshint">' + (embEarly ? 'Legendas de dentro do ficheiro: − só antecipa falas que já passaram'
                                         : '◀ ▶ escolher  ·  OK carregar  ·  Return fecha') + '</div>';
    m.style.width = w + 'px';
    m.className = 'pmenu';
    var r = btn.getBoundingClientRect();
    m.style.left = Math.max(20, Math.min(1920 - w - 20, Math.round(r.left - 200))) + 'px';
    m.style.bottom = Math.round(1080 - r.top + 33) + 'px';
  }
  function closeMenu() { menu = null; $('pMenu').className = 'pmenu hidden'; $('pMenu').innerHTML = ''; paintFocus(); }
  function menuKey(k, K) {
    if (menu.kind === 'sync') {
      // o painel fica aberto enquanto se mexe: só Voltar o fecha (ou uns segundos sem tocar em nada)
      // ◀ ▶ escolhem o botão (−, ↺ repor, +); OK carrega no que tem o foco (OK outra vez = mais um passo)
      if (k === K.LEFT || k === K.RIGHT) {
        menu.index = Math.max(0, Math.min(2, menu.index + (k === K.LEFT ? -1 : 1)));
        renderSync(); syncIdle();
      }
      // o clique do ponteiro também manda OK: não conta duas vezes
      else if (k === K.ENTER) { if (Date.now() - syncClickAt > 400) { syncDo(menu.index); syncEnterAt = Date.now(); } }
      else if (k === K.BACK) closeMenu();
      showControls();
      return;
    }
    var it = menu.items[menu.index];
    if (k === K.UP || k === K.DOWN) {
      var i = menu.index, d = k === K.UP ? -1 : 1;
      do { i += d; } while (i >= 0 && i < menu.items.length && menu.items[i].type !== 'opt');
      if (i >= 0 && i < menu.items.length) { menu.index = i; renderMenu(); }
    } else if (k === K.ENTER && it && it.type === 'opt') { var fn = it.onSelect; closeMenu(); fn(); }
    else if (k === K.BACK || k === K.LEFT) closeMenu();
    showControls();
  }

  function updateFileSubs(l, pickPath) {
    if (!P || P.id !== l.id) return;
    var cur = P.sub;
    var files = (l.subs || []).filter(function (s) { return s.group === 'file'; }).map(function (s) {
      var o = {}; for (var k in s) if (s.hasOwnProperty(k)) o[k] = s[k]; return o;
    });
    var before = P.subOptions.filter(function (o) { return o.group === 'file'; }).map(function (o) { return o.path; }).join('|');
    var after = files.map(function (o) { return o.path; }).join('|');
    if (before === after && !pickPath) return;
    P.link.subs = l.subs; if (l.file) P.opts.file = l.file;
    P.subOptions = files.concat(P.subOptions.filter(function (o) { return o.group !== 'file'; }));
    if (cur && cur.group === 'file') {
      P.sub = null;
      for (var i = 0; i < files.length; i++) if (files[i].path === cur.path) P.sub = files[i];
      if (!P.sub) loadSubtitle(); // as que estavam a dar já não existem
    }
    var pick = null;
    if (pickPath) for (var j = 0; j < files.length; j++) if (files[j].path === pickPath) pick = files[j];
    if (pick) { if (P.sub === pick) loadSubtitle(); else selectSub(pick); toast('Legendas recebidas do PC: ' + codeOf(pick)); }
    if (menu && menu.kind === 'subs') { var idx = menu.index; openMenu('subs'); if (menu) { menu.index = Math.min(idx, menu.items.length - 1); renderMenu(); } }
    updateInfo();
  }

  function selectSub(o) {
    if (P.sub === o) return;
    P.sub = o;
    P.subChosen = true;
    prefs.subLang = o ? (o.lang || prefs.subLang) : null;
    savePrefs();
    rememberTracks();
    loadSubtitle();
    paintFocus();
  }
  function cycleSub() {
    var list = [null].concat(P.subOptions), i = list.indexOf(P.sub);
    selectSub(list[(i + 1) % list.length]);
    toast(P.sub ? 'Legendas: ' + codeOf(P.sub) : 'Legendas desligadas');
  }
  function selectAudio(i) {
    if (P.audio === i) return;
    P.audio = i;
    prefs.audioLang = P.audioList[i] && P.audioList[i].lang || prefs.audioLang;
    savePrefs();
    rememberTracks();
    var t = P.engineAudio[i];
    if (!t || !eng.setAudio(t)) toast('Não foi possível mudar o áudio.');
    updateInfo();
  }
  function cycleAudio() {
    if (P.audioList.length < 2) { toast('Este vídeo só tem uma faixa de áudio.'); return; }
    selectAudio((P.audio + 1) % P.audioList.length);
    toast('Áudio: ' + trackName(P.audioList, P.audio));
  }
  function selectAspect(a) { P.aspect = a; applyAspect(); paintFocus(); }
  function cycleAspect() {
    var list = ASPECTS.filter(function (a) { return !(a.id === 'fill' && eng && eng.canFill === false); });
    var i = 0; for (var j = 0; j < list.length; j++) if (list[j].id === P.aspect) i = j;
    selectAspect(list[(i + 1) % list.length].id);
    toast('Rácio: ' + list[(i + 1) % list.length].title);
  }
  // ---------- teclas (o app.js passa-as quando o leitor está aberto) ----------
  function key(k, K) {
    if (!P) return false;
    if (k === K.STOP) { close(); return true; }
    if (menu) { menuKey(k, K); return true; }
    if (k === K.BACK) { close(); return true; }
    if (P.error) return true;
    if (k === K.PLAYPAUSE) { togglePlay(); return true; }
    if (k === K.PLAY) { if (eng.paused()) togglePlay(); return true; }
    if (k === K.PAUSE) { if (!eng.paused()) togglePlay(); return true; }
    if (k === K.RW) { seekBy(-30); return true; }
    if (k === K.FF) { seekBy(30); return true; }
    if (k === K.RED) { seekTo(0); showControls(); toast('Do início'); return true; }
    if (k === K.GREEN) { cycleAudio(); showControls(); return true; }
    if (k === K.YELLOW) { cycleSub(); showControls(); return true; }
    if (k === K.BLUE) { cycleAspect(); showControls(); return true; }
    if (!controlsVisible) {
      // controlos escondidos: ◀ ▶ avançam/recuam logo; OK pausa; ▲ ▼ mostram os controlos
      if (k === K.LEFT) seekBy(-10);
      else if (k === K.RIGHT) seekBy(10);
      else if (k === K.ENTER) togglePlay();
      else showControls();
      return true;
    }
    if (focus === 'bar') {
      if (k === K.LEFT) seekBy(-10);
      else if (k === K.RIGHT) seekBy(10);
      else if (k === K.DOWN) { focus = 'play'; paintFocus(); }
      // OK na barra: pausa / continua (o foco fica na barra)
      else if (k === K.ENTER) togglePlay();
    } else {
      var i = BUTTONS.indexOf(focus);
      // ◀ ▶ dão a volta: depois do último botão vem o primeiro (e antes do primeiro, o último)
      if (k === K.LEFT) focus = BUTTONS[(i - 1 + BUTTONS.length) % BUTTONS.length];
      else if (k === K.RIGHT) focus = BUTTONS[(i + 1) % BUTTONS.length];
      else if (k === K.UP) focus = 'bar';
      else if (k === K.ENTER) { activate(focus); return true; }
      paintFocus();
    }
    showControls();
    return true;
  }

  // app em segundo plano (botão Home, outra app): o AVPlay tem de largar o vídeo
  document.addEventListener('visibilitychange', function () {
    if (!P || !eng) return;
    if (document.hidden) { if (P.opts.onProgress) P.opts.onProgress(eng.time(), P.dur); eng.suspend(); }
    else { eng.restore(); showControls(); }
  });

  // ponteiro do comando por cima do − / + do painel de sincronizar: o foco vai para lá (o OK do ponteiro carrega nesse)
  document.addEventListener('mouseover', function (e) {
    var t = e.target;
    while (t && t !== document.body && SYNC_BTNS.indexOf(t.id) < 0) t = t.parentNode;
    if (!t || t === document.body || !menu || menu.kind !== 'sync') return;
    var i = SYNC_BTNS.indexOf(t.id);
    if (menu.index !== i) { menu.index = i; renderSync(); }
  });

  // rato / ponteiro do comando
  document.addEventListener('click', function (e) {
    if (!P) return;
    var t = e.target;
    while (t && t !== document.body) {
      if (t.id === 'pDur') { showRemaining = !showRemaining; updateTime(); return; }
      if (t.id && t.id.indexOf('btn-') === 0) { focus = t.id.slice(4); activate(focus); paintFocus(); return; }
      if (SYNC_BTNS.indexOf(t.id) >= 0 && menu && menu.kind === 'sync') {
        var bi = SYNC_BTNS.indexOf(t.id);
        if (!(menu.index === bi && Date.now() - syncEnterAt < 400)) { syncDo(bi); syncClickAt = Date.now(); }
        showControls(); return;
      }
      if (t.id && /^mi\d+$/.test(t.id) && menu) { menu.index = +t.id.slice(2); var it = menu.items[menu.index]; if (it.type === 'opt') { closeMenu(); it.onSelect(); } return; }
      if (t.id === 'pBar' && P.dur) { var r = t.getBoundingClientRect(); seekTo((e.clientX - r.left) / r.width * P.dur); showControls(); return; }
      t = t.parentNode;
    }
    showControls();
  });

  // ícones fixos dos botões
  function initIcons() {
    $('btn-back').innerHTML = ICON.back; $('btn-fwd').innerHTML = ICON.fwd; $('btn-stop').innerHTML = ICON.stop;
    $('btn-play').innerHTML = ICON.pause; $('btn-subs').innerHTML = ICON.subs; $('btn-sync').innerHTML = ICON.sync; $('btn-audio').innerHTML = ICON.lang + '<span id="pAudioLang" class="plang"></span>'; $('btn-aspect').innerHTML = ICON.aspect;
    $('btn-mute').innerHTML = ICON.vol3;
  }
  if (document.readyState !== 'loading') initIcons(); else document.addEventListener('DOMContentLoaded', initIcons);

  // ---------- comando a partir do PC (o leitor do PC tem os mesmos botões) ----------
  function visibleAspects() { return ASPECTS.filter(function (a) { return !(a.id === 'fill' && eng && eng.canFill === false); }); }
  function remoteState() {
    if (!P) return null;
    var started = !!(eng && eng.started());
    return {
      id: P.id, title: $('pTitle').textContent, started: started, paused: !started || eng.paused(),
      time: Math.round((pendingSeek !== null ? pendingSeek : P.time) * 10) / 10, dur: Math.round((P.dur || 0) * 10) / 10,
      vol: getVolume(), remaining: showRemaining, error: P.error ? $('playerMsg').textContent.replace(/Voltar sai$/, '').trim() : null,
      info: $('pInfo').textContent,
      audio: P.audioList.map(function (a) { return { name: codeOf(a), detail: '', lang: a.lang ? String(a.lang) : null }; }), audioSel: P.audio === null ? -1 : P.audio,
      subs: P.subOptions.map(function (o) { return { name: codeOf(o), detail: '', group: o.group }; }),
      subSel: P.sub ? P.subOptions.indexOf(P.sub) : -1,
      aspect: P.aspect, aspects: visibleAspects().map(function (a) { return { id: a.id, title: a.title, detail: a.detail }; })
    };
  }
  // c.a: toggle · back · fwd · seek (c.t) · stop (■: início e pausa) · close · start · mute · vol (c.v) · sub (c.i) · audio (c.i) · aspect (c.id) · remaining
  function remoteCommand(c) {
    if (!P || !c) return;
    if (c.a === 'close') { close(); return; }
    if (menu) closeMenu();
    if (c.a === 'mute') toggleMute();
    else if (c.a === 'vol') setVolume(+c.v || 0);
    else if (c.a === 'remaining') { showRemaining = !showRemaining; updateTime(); }
    else if (!P.error && eng && eng.started()) {
      if (c.a === 'toggle') togglePlay();
      else if (c.a === 'play') { if (eng.paused()) togglePlay(); }
      else if (c.a === 'pause') { if (!eng.paused()) togglePlay(); }
      else if (c.a === 'back') seekBy(-10);
      else if (c.a === 'fwd') seekBy(10);
      else if (c.a === 'seek' && P.dur) { seekTo(+c.t || 0); flash(+c.t < P.time ? 'back' : 'fwd'); }
      else if (c.a === 'start') { seekTo(0); toast('Do início'); }
      else if (c.a === 'stop') stop();
      else if (c.a === 'sub') { var o = +c.i >= 0 ? P.subOptions[+c.i] : null; if (+c.i < 0 || o) { selectSub(o); toast(o ? 'Legendas: ' + codeOf(o) : 'Legendas desligadas'); } }
      else if (c.a === 'audio' && P.audioList[+c.i]) { selectAudio(+c.i); toast('Áudio: ' + trackName(P.audioList, P.audio)); }
      else if (c.a === 'aspect') { var asp = visibleAspects().filter(function (a) { return a.id === c.id; })[0]; if (asp) { selectAspect(asp.id); toast('Rácio: ' + asp.title); } }
    }
    showControls();
  }

  window.Player = {
    open: open,
    remote: remoteState,
    command: remoteCommand,
    close: function () { close(); },
    key: key,
    isOpen: function () { return !!P; },
    // o que está a dar (para o PC) e controlo a partir do PC: 'pause' | 'resume' | 'stop'
    state: function () { return P ? { id: P.id, paused: !!(eng && eng.started() && eng.paused()) } : null; },
    control: function (a) {
      if (!P) return;
      if (a === 'stop') { close(); return; }
      if (!eng || !eng.started()) return;
      if ((a === 'pause' && !eng.paused()) || (a === 'resume' && eng.paused())) togglePlay();
      showControls();
    },
    currentId: function () { return P && P.id; },
    // a pasta do filme mudou (ex.: chegou um .srt do PC): atualiza as legendas "ENCONTRADAS PARA ESTE FILME" sem fechar o
    // leitor; pickPath = escolhe já essas legendas
    updateSubs: updateFileSubs,
    _parseSrt: parseSrt
  };
})();
