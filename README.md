# Sistema de Ponto — Portaria

Aplicação pública independente do painel administrativo, conectada ao mesmo projeto Supabase.

## Segurança e permissões
- Não existe cadastro público.
- O responsável precisa ter uma conta criada manualmente em **Supabase → Authentication → Users**.
- A conta só entra se estiver ativa em `public.portaria_users`.
- Portaria pode consultar colaboradores ativos e registrar a frequência do dia atual.
- Não pode alterar ou excluir registros, editar colaboradores ou acessar relatórios administrativos.
- Presenças exigem foto (JPG/PNG/WEBP, até 5 MB) e confirmação humana presencial. Não há reconhecimento facial.
- Fotos ficam no bucket privado `attendance-proofs`.

## Configuração do Supabase
Projeto: `hdecwcuzqlhdrkevwfia`.

A migration `supabase/migrations/20261210020000_portaria_access.sql` cria as autorizações e políticas de RLS/Storage. Ela já foi aplicada no banco.

Para autorizar um responsável:
1. Crie o usuário em **Authentication → Users → Add user** (não habilite signup público).
2. Copie o UUID.
3. Execute no SQL Editor, substituindo os valores:

```sql
insert into public.portaria_users (user_id, full_name, active)
values ('UUID_DO_USUARIO', 'NOME_DO_RESPONSAVEL', true);
```

Para bloquear o acesso sem apagar a conta:

```sql
update public.portaria_users set active = false where user_id = 'UUID_DO_USUARIO';
```

Somente administradores ativos do painel podem gerenciar `portaria_users`.

## Publicação
O site estático usa `index.html`, `style.css` e `script.js`. Publique a raiz em um host estático. A chave publishable no navegador é pública por definição; nunca adicione chave `service_role` ou secret ao front-end.
