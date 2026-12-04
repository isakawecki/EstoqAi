// Pasta onde o multer grava a foto recebida antes da leitura.
// Em desenvolvimento é a pasta final (UPLOAD_DIR); com o Supabase Storage é só uma pasta temporária
// (veja src/services/armazenamento.js). A foto só sai pela rota autenticada /notas-fiscais/:id/imagem.
const armazenamento = require('../services/armazenamento');

module.exports = { UPLOAD_DIR: armazenamento.pastaDeRecebimento };
