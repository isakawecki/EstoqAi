const path = require('path');
const fs = require('fs');

// Pasta das fotos das notas. Fica fora de src e do Git, e a foto só sai pela rota autenticada /notas-fiscais/:id/imagem.
const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.resolve(__dirname, '../../uploads/notas');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

module.exports = { UPLOAD_DIR };
