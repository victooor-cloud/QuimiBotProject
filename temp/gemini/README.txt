CONFIGURAÇÃO GEMINI — VERSÃO ESTÁTICA

O QuimiBot agora roda diretamente no navegador e não possui backend Python/Flask.

- Modelos, tiers, capacidades, parâmetros e rotas continuam definidos em gemini_configs.json.
- As chaves API não são armazenadas nesse arquivo. Informe uma chave no menu Configurações da interface.
- Os prompts .txt dentro desta pasta são carregados pelo navegador quando uma conversa é enviada.
- Anexos novos são enviados como inlineData em Base64: limite de 12 MB de arquivos por mensagem e de 19 MB para o pedido completo.
- Referências antigas da Gemini Files API ainda podem ser usadas enquanto não expirarem.
- A pesquisa Google/grounding só é ativada quando o modelo selecionado declara suporte em model_capabilities.
- A chave inserida é salva no localStorage do navegador. Não a coloque em arquivos públicos nem em commits.

A API Gemini é chamada diretamente pelo navegador. Para um serviço público multiusuário com chave compartilhada, use um backend/proxy com armazenamento seguro de segredos; GitHub Pages não executa código de servidor.
