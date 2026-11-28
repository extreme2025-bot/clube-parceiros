# Regras do Claude Code neste repositório

## Quem faz o quê: Opus planeja, Sonnet executa (desde 28/11/2026, ordem do dono: "cada alteração seja feita pelo agente Opus primeiro e depois o Sonnet para qualquer desenvolvimento braçal, rodar código, editar e testar. Isso alivia os custos do plano")

1. A sessão roda no Sonnet (`.claude/settings.json`). Não troque o modelo da sessão para Opus.
2. Toda alteração (correção, ajuste ou funcionalidade) começa pelo agente `planejador` (`.claude/agents/planejador.md`, Opus, só lê): ele acha a causa,
   delimita só a parte defeituosa e devolve o plano. Passe a ele o pedido do dono com as palavras dele.
3. A sessão (Sonnet) executa o plano: edita, roda e testa. Não amplie o escopo além do plano. Plano errado: volte ao `planejador` com a evidência.
4. Correção só mexe na parte defeituosa e só testa o que ela alcança.
5. Testa antes de subir: depois do commit, `.claude/conferir.sh`. Aqui ele confere a sintaxe dos `.js` alterados, o teste do código QR quando ele mudou, os links das páginas alteradas e o teste de fumaça no navegador (`tests/e2e-smoke.js`, só leitura no Supabase) quando a tela mudou.
   O porteiro (gancho em `.claude/settings.json`) bloqueia `git push`, abrir ou juntar PR e disparar fluxo do GitHub de commit que não passou.
   Teste que não roda nesta máquina: `.claude/conferir.sh --sem-teste "motivo"`, e o motivo vai no PR. Cole no PR o resumo que o script imprime.

## Juntar e implantar sem esperar o dono (desde 28/11/2026, ordem do dono: "Pode juntar e implantar, se passou nunca espere por mim, adicione essa regra. O processo não pode me esperar nessas etapas")

1. Teste pontual passou (`.claude/conferir.sh`) e o GitHub verde no PR: junte o PR na hora
   (`gh api -X PUT repos/extreme2025-bot/clube-parceiros/pulls/<n>/merge -f merge_method=merge`). Juntar no main é a implantação. Não peça licença.
2. Falhou em qualquer etapa: corrija e repita. Ao dono só vai o que não deu para resolver, com a causa e o que falta dele.
3. Depois de juntar, avise o dono num resumo curto: o que entrou e os testes que passaram. O aviso não é pedido de licença.
4. Continuam com o dono: ação de dinheiro real e a parte fiscal.

## Economia
- Arquivo grande: Grep primeiro, Read só do trecho. Saída de comando vai para arquivo; para a conversa, só o resumo e as linhas de falha.
- Uma tarefa por chat e chat novo a cada entrega: conversa longa custa mais a cada mensagem.
