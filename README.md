# Sistema de Ponto — Portaria

Aplicação pública independente do painel administrativo, conectada ao mesmo projeto Supabase.

## Funcionamento
- O responsável entra com uma conta autorizada em `public.portaria_users`.
- O terminal abre a câmera e procura um único rosto por vez.
- A imagem é comparada aos modelos faciais cadastrados pelo administrador.
- Quando a correspondência é clara, a entrada do dia é registrada automaticamente.
- Se não houver cadastro, houver ambiguidade ou ocorrer falha, o responsável pode selecionar o colaborador e confirmar a identidade presencialmente.
- Cada colaborador pode registrar uma entrada por dia. O painel administrativo acompanha os estados na aba **Verificação**.

## Segurança
- Não existe cadastro público.
- A Portaria não pode cadastrar colaboradores, alterar horários ou acessar relatórios administrativos.
- Modelos faciais são entregues somente à sessão autenticada e ativa da Portaria por uma RPC restrita.
- Fotos de referência ficam em bucket privado e não são expostas ao terminal.
- O reconhecimento não possui prova de vida. O responsável deve supervisionar e conferir exceções; fotos ou vídeos podem enganar sistemas sem liveness.
- Dados faciais são dados pessoais sensíveis pela LGPD. O cadastro deve ocorrer após informação clara e consentimento documentado, com controle de acesso, retenção e exclusão.

## Supabase
Projeto: `hdecwcuzqlhdrkevwfia`.
A migration `20261210021000_portaria_face_recognition_punches.sql` cria os modelos, funções de consulta e registro e a tabela `attendance_punches`. O registro é restrito ao dia atual em `America/Sao_Paulo`.

## Publicação
Publique a raiz deste repositório em um host estático HTTPS. A câmera exige contexto seguro (HTTPS) e permissão do navegador. Nunca inclua chaves secretas ou `service_role` no front-end.
