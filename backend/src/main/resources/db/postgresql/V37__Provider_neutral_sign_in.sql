-- Accounts are found by the subject of whichever OpenID Connect provider signs people in.
-- The names no longer mention one product; the subjects themselves are unchanged.
alter table users rename column keycloak_sub to oidc_sub;
update users set primary_auth_provider = 'OIDC' where primary_auth_provider = 'KEYCLOAK';
update users set last_oauth_provider = 'OIDC' where last_oauth_provider = 'KEYCLOAK';
update user_auth_providers set auth_provider = 'OIDC' where auth_provider = 'KEYCLOAK';
