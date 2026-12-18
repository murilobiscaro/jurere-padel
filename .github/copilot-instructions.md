# Instruções do projeto

- Mantenha a aplicação em JavaScript, HTML e CSS sem framework de UI; utilize Vite para build e GitHub Pages para hospedagem.
- Toda operação com dados deve passar pelo cliente oficial do Supabase e respeitar o esquema em `supabase/schema.sql` e as políticas RLS.
- Nunca inclua a chave `service_role`, credenciais de banco ou segredos no frontend. Somente URL e chave publicável/anon podem ser usadas como `VITE_*`.
- Usuários são criados pela administração do Supabase; não habilite cadastro público sem revisar o modelo de autorização.
- Reservas devem validar conflitos localmente e pela função transacional `save_booking` no banco.
- Antes de concluir mudanças, execute `npm test` e `npm run build`.
- Mantenha a interface e documentação em português brasileiro, responsivas e sem painéis financeiros ou relatórios avançados.
