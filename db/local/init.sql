-- 只給本機與 GitHub Actions。Neon 上這些角色由 Neon 建立。
-- app_owner 對應 Neon 的 neondb_owner：不是 superuser，才能提早發現 Neon 上跑不動的 migration。
create role app_owner login password 'local' createrole bypassrls;
create role authenticator login noinherit password 'local';
alter database liaoshu owner to app_owner;
alter schema public owner to app_owner;
