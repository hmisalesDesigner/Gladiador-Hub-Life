// Poses do mapa muscular. Para acrescentar uma pose nova:
// 1) salve a imagem em assets/mapa/ (mesma proporção: 720×740 px, fundo #03142a);
// 2) opcional: uma silhueta (PNG branco no corpo, preto no fundo) do mesmo tamanho, que limita as cores ao corpo;
// 3) copie um bloco abaixo e ajuste as áreas. Coordenadas em % da imagem (0 a 100):
//    poli: [x1, y1, x2, y2, ...]   elipse: [cx, cy, raioX, raioY, giroEmGraus]   ret: [x, y, largura, altura, canto]
// Grupos válidos: peito, ombros, biceps, triceps, antebraco, abdomen, obliquos, quadriceps, adutores, panturrilha,
//                 trapezio, dorsais, romboides, lombar, gluteos, posteriores
// Rótulos (opcional): lista de [texto, x, y] em %.
window.POSES_MAPA = {
  segundos: 15, // tempo de cada pose quando há mais de uma
  poses: [
    {
      id: "frente-costas",
      nome: "Frente e costas",
      img: "assets/mapa/pose-1.jpg",
      silhueta: "assets/mapa/pose-1-silhueta.png",
      largura: 720, altura: 740,
      rotulos: [["FRENTE", 24.31, 98.6], ["COSTAS", 75, 98.6]],
      areas: [
      {g: "abdomen", ret: [20.56, 28.51, 7.5, 14.05, 1.94]},
      {g: "ombros", elipse: [13.61, 22.7, 2.92, 4.19, 22]},
      {g: "peito", poli: [24.17, 19.59, 19.72, 18.78, 16.53, 20.14, 15.28, 23.38, 16.81, 26.76, 20.28, 27.97, 24.17, 27.16]},
      {g: "biceps", elipse: [12.08, 30.41, 1.94, 4.86, 14]},
      {g: "antebraco", elipse: [8.89, 41.62, 2.08, 5.95, 24]},
      {g: "obliquos", poli: [20.14, 28.51, 17.36, 27.7, 16.11, 32.03, 16.81, 38.51, 18.47, 42.57, 20.42, 42.57]},
      {g: "quadriceps", poli: [14.44, 61.22, 21.25, 61.22, 21.11, 66.89, 19.58, 70.41, 16.53, 70.54, 14.86, 67.16]},
      {g: "adutores", poli: [21.53, 61.22, 23.47, 61.22, 23.33, 65, 21.94, 67.43]},
      {g: "panturrilha", poli: [15.42, 71.89, 20.42, 71.89, 20.14, 79.32, 19.03, 86.89, 16.81, 86.89, 15.28, 79.32]},
      {g: "ombros", elipse: [35, 22.7, 2.92, 4.19, -22]},
      {g: "peito", poli: [24.44, 19.59, 28.89, 18.78, 32.08, 20.14, 33.33, 23.38, 31.81, 26.76, 28.33, 27.97, 24.44, 27.16]},
      {g: "biceps", elipse: [36.53, 30.41, 1.94, 4.86, -14]},
      {g: "antebraco", elipse: [39.72, 41.62, 2.08, 5.95, -24]},
      {g: "obliquos", poli: [28.47, 28.51, 31.25, 27.7, 32.5, 32.03, 31.81, 38.51, 30.14, 42.57, 28.19, 42.57]},
      {g: "quadriceps", poli: [34.17, 61.22, 27.36, 61.22, 27.5, 66.89, 29.03, 70.41, 32.08, 70.54, 33.75, 67.16]},
      {g: "adutores", poli: [27.08, 61.22, 25.14, 61.22, 25.28, 65, 26.67, 67.43]},
      {g: "panturrilha", poli: [33.19, 71.89, 28.19, 71.89, 28.47, 79.32, 29.58, 86.89, 31.81, 86.89, 33.33, 79.32]},
      {g: "trapezio", poli: [73.06, 10.81, 76.94, 10.81, 77.78, 14.86, 83.61, 17.97, 79.86, 19.32, 77.08, 25, 75.69, 33.38, 74.31, 33.38, 72.92, 25, 70.14, 19.32, 66.39, 17.97, 72.22, 14.86]},
      {g: "lombar", poli: [72.92, 34.46, 77.08, 34.46, 78.89, 42.03, 71.11, 42.03]},
      {g: "ombros", elipse: [85.42, 22.84, 2.92, 4.05, -22]},
      {g: "triceps", elipse: [87.64, 30.41, 1.94, 4.86, -14]},
      {g: "antebraco", elipse: [90.69, 41.49, 2.08, 5.95, -24]},
      {g: "dorsais", poli: [83.06, 23.92, 84.03, 29.05, 82.64, 35.14, 79.17, 40.95, 77.5, 38.51, 76.25, 33.38, 77.78, 29.32, 79.72, 26.62]},
      {g: "gluteos", elipse: [79.44, 51.76, 4.03, 4.05, 8]},
      {g: "posteriores", poli: [83.47, 61.22, 75.83, 61.22, 76.11, 66.22, 77.5, 70.27, 81.81, 70.27, 83.19, 66.22]},
      {g: "panturrilha", elipse: [80.56, 76.35, 3.33, 6.22, 0]},
      {g: "ombros", elipse: [64.58, 22.84, 2.92, 4.05, 22]},
      {g: "triceps", elipse: [62.36, 30.41, 1.94, 4.86, 14]},
      {g: "antebraco", elipse: [59.31, 41.49, 2.08, 5.95, 24]},
      {g: "dorsais", poli: [66.94, 23.92, 65.97, 29.05, 67.36, 35.14, 70.83, 40.95, 72.5, 38.51, 73.75, 33.38, 72.22, 29.32, 70.28, 26.62]},
      {g: "gluteos", elipse: [70.56, 51.76, 4.03, 4.05, -8]},
      {g: "posteriores", poli: [66.53, 61.22, 74.17, 61.22, 73.89, 66.22, 72.5, 70.27, 68.19, 70.27, 66.81, 66.22]},
      {g: "panturrilha", elipse: [69.44, 76.35, 3.33, 6.22, 0]},
      {g: "romboides", poli: [75.42, 19.59, 77.64, 20, 79.03, 22.97, 77.92, 26.62, 75.42, 28.24]},
      {g: "romboides", poli: [74.58, 19.59, 72.36, 20, 70.97, 22.97, 72.08, 26.62, 74.58, 28.24]},
      ],
    },
  ],
};
