# QuimiBot · GitHub Pages

Esta versão é estática: roda no navegador com HTML, CSS e JavaScript. Não precisa de Python, Flask, servidor próprio, build ou instalação de dependências.

## Publicar no GitHub Pages

1. Extraia o ZIP.
2. Envie **o conteúdo desta pasta** para a raiz do repositório (o `index.html` precisa ficar na raiz, não dentro de uma subpasta adicional).
3. No GitHub, abra **Settings → Pages**.
4. Em **Build and deployment**, escolha **Deploy from a branch**.
5. Selecione a branch usada no repositório e a pasta **/(root)**; salve.
6. Abra o endereço publicado pelo GitHub Pages.

Os caminhos dos arquivos são relativos, então o site também funciona em endereços no formato `usuario.github.io/nome-do-repositorio/`.

## Chave Gemini

Abra o menu de conversas → **Configurações** → **Chave API Gemini**, cole uma ou mais chaves (separadas por vírgula) e salve. A chave fica no `localStorage` daquele navegador e não é gravada nos arquivos do repositório. O arquivo `gemini/gemini_configs.json` mantém os modelos, níveis, parâmetros e rotas de prompts, mas não contém chaves.

**Atenção:** este projeto chama a API Gemini diretamente do navegador. Uma chave inserida no navegador é usada por aquele navegador e pode ser vista por quem controla esse dispositivo/sessão. Não coloque uma chave pessoal em arquivos públicos, no JSON, no JavaScript ou em commits. Para um produto público com vários usuários e uma chave compartilhada, é necessário um backend/proxy com gerenciamento seguro de segredos; GitHub Pages sozinho não oferece isso.

## O que permanece no app

- Interface, temas, histórico local, cálculos e ferramentas em JavaScript.
- Classificação JEV com fallback local quando o serviço externo não responder.
- Streaming de respostas Gemini diretamente do navegador.
- Anexos enviados inline em Base64, sem um servidor de upload (limite de 12 MB por mensagem).
- Prompts de sistema e configuração de modelos na pasta `gemini/`.

Conversas e preferências são armazenadas localmente no navegador. Não há sincronização de histórico entre dispositivos.

Se alguma chave do arquivo original já tiver sido enviada a um repositório público, revogue-a no Google AI Studio/Google Cloud e crie outra antes de continuar usando-a. As chaves que estavam no JSON original não foram incluídas nesta versão estática.
