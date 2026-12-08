/**
 * Backup dos ARQUIVOS anexados do Terceirizei OS (RG, contratos, IPTU, alvarás...) no Google Drive.
 * Complementa o backup das tabelas (google-apps-script.gs). Roda dentro da SUA conta Google.
 *
 * Como funciona: a cada hora, pergunta ao sistema quais arquivos existem e copia para o Drive só os que
 * ainda não estão lá (incremental). Fica em "Backups Terceirizei OS - Arquivos" > uma pasta por cliente.
 * Retenção: o arquivo de uma tarefa CONCLUÍDA fica 30 dias no Drive (contados de quando a tarefa entrou em
 * "Concluído") e depois a cópia do Drive vai para a lixeira (o Drive a apaga de vez em 30 dias). Só a cópia do Drive
 * é removida; o arquivo no sistema continua. Arquivos de tarefas abertas, ou sem tarefa, ficam no Drive sem prazo.
 * Se a tarefa for reaberta, o arquivo volta para o Drive na próxima execução.
 *
 * Passo a passo (uma vez só):
 *  1. No MESMO projeto do script.google.com onde já está o backup das tabelas, crie um novo arquivo
 *     (+ > Script) chamado "arquivos" e cole este conteúdo. Salve.
 *     (A propriedade BACKUP_TOKEN já configurada é reaproveitada.)
 *  2. Escolha a função "criarGatilhoArquivos" e clique em Executar (autorize se pedir).
 *  3. Rode "executarBackupArquivos" uma vez para testar: os arquivos aparecem no Drive.
 *
 * Observação: o arquivo do script das tabelas também declara BASE_URL; aqui usamos nomes próprios
 * (URL_SISTEMA, PASTA_ARQUIVOS) para os dois poderem ficar no mesmo projeto sem conflito.
 */

const URL_SISTEMA = "https://app.terceirizeibpo.com.br";
const PASTA_ARQUIVOS = "Backups Terceirizei OS - Arquivos";
const ARQUIVOS_POR_PAGINA = 200;
const LIMITE_EXECUCAO_MS = 4.5 * 60 * 1000; // o Apps Script para em 6 min; o que sobrar continua na próxima hora
const TENTATIVAS_ARQ = 4;
const ESPERA_ARQ_SEGUNDOS = [5, 15, 30];

function executarBackupArquivos() {
  const inicio = new Date().getTime();
  try {
    const token = PropertiesService.getScriptProperties().getProperty("BACKUP_TOKEN");
    if (!token) throw new Error("Propriedade BACKUP_TOKEN não configurada.");

    const raiz = pastaFilha_(DriveApp.getRootFolder(), PASTA_ARQUIVOS);
    const pastasClientes = {};
    let copiados = 0;
    let jaExistiam = 0;
    let removidos = 0;
    let offset = 0;
    let total = 0;
    let incompleto = false;

    while (true) {
      const pagina = jsonArq_("/api/backup/files?offset=" + offset + "&limit=" + ARQUIVOS_POR_PAGINA, token);
      total = pagina.total;
      for (let i = 0; i < pagina.files.length; i++) {
        if (new Date().getTime() - inicio > LIMITE_EXECUCAO_MS) {
          incompleto = true;
          break;
        }
        const f = pagina.files[i];
        const clienteNome = limparNome_(f.clientName) || "sem-nome";
        const pasta = pastasClientes[clienteNome] || (pastasClientes[clienteNome] = pastaFilha_(raiz, clienteNome));
        const nome = f.documentId.slice(0, 8) + "-v" + f.version + "-" + limparNome_(f.fileName);
        if (f.expired) {
          // Tarefa concluída há 30+ dias: remove a cópia do Drive (vai para a lixeira) e não recria.
          const antigos = pasta.getFilesByName(nome);
          while (antigos.hasNext()) {
            antigos.next().setTrashed(true);
            removidos++;
          }
          continue;
        }
        if (pasta.getFilesByName(nome).hasNext()) {
          jaExistiam++;
          continue;
        }
        const blob = baixarArquivo_(f.path, token).setName(nome);
        const criado = pasta.createFile(blob);
        criado.setDescription(f.documentName + " — " + f.category + " — " + f.path);
        copiados++;
      }
      if (incompleto || pagina.files.length < ARQUIVOS_POR_PAGINA) break;
      offset += ARQUIVOS_POR_PAGINA;
    }

    Logger.log("Arquivos: " + total + " no sistema, " + jaExistiam + " já estavam no Drive, " + copiados + " copiados agora, " + removidos + " removidos (tarefa concluída há 30+ dias)." + (incompleto ? " Tempo esgotado: o resto continua na próxima execução." : ""));
  } catch (erro) {
    MailApp.sendEmail(
      Session.getEffectiveUser().getEmail(),
      "FALHA no backup dos arquivos do Terceirizei OS",
      "O backup dos arquivos falhou em " + new Date() + ":\n\n" + erro
    );
    throw erro;
  }
}

function criarGatilhoArquivos() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "executarBackupArquivos") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("executarBackupArquivos").timeBased().everyHours(1).create();
}

function pastaFilha_(pai, nome) {
  const existentes = pai.getFoldersByName(nome);
  return existentes.hasNext() ? existentes.next() : pai.createFolder(nome);
}

function limparNome_(texto) {
  return String(texto || "").replace(/[\\/:*?"<>|\r\n]+/g, "_").trim().slice(0, 100);
}

function baixarArquivo_(caminho, token) {
  const resposta = tentar_("/api/backup/file?path=" + encodeURIComponent(caminho), token);
  return resposta.getBlob();
}

function jsonArq_(caminho, token) {
  return JSON.parse(tentar_(caminho, token).getContentText());
}

function tentar_(caminho, token) {
  let ultimoErro = null;
  for (let tentativa = 1; tentativa <= TENTATIVAS_ARQ; tentativa++) {
    try {
      const resposta = UrlFetchApp.fetch(URL_SISTEMA + caminho, {
        headers: { Authorization: "Bearer " + token },
        muteHttpExceptions: true,
      });
      const codigo = resposta.getResponseCode();
      if (codigo === 200) return resposta;
      const erro = new Error("HTTP " + codigo + " em " + caminho.split("?")[0] + ": " + resposta.getContentText().slice(0, 200));
      // 4xx (token errado, arquivo inexistente) é erro definitivo; repetir não resolve.
      if (codigo < 500 && codigo !== 408 && codigo !== 429) {
        erro.definitivo = true;
        throw erro;
      }
      ultimoErro = erro;
    } catch (erro) {
      if (erro.definitivo) throw erro;
      ultimoErro = erro;
    }
    if (tentativa < TENTATIVAS_ARQ) Utilities.sleep(ESPERA_ARQ_SEGUNDOS[tentativa - 1] * 1000);
  }
  throw new Error("Falhou após " + TENTATIVAS_ARQ + " tentativas em " + caminho.split("?")[0] + ": " + ultimoErro);
}
