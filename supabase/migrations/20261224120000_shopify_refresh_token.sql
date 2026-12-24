-- Shopify's access keys now last an hour and come with a refresh token that
-- renews them (required for public apps; permanent keys are refused for new
-- installs from 2027-01-01). Encrypted by the app like the access token beside
-- it (fieldContext.shopifyRefreshToken) and server only: store_credentials has
-- RLS on with no policies.
alter table public.store_credentials
  add column if not exists shopify_refresh_token text;

comment on column public.store_credentials.shopify_refresh_token is
  'Encrypted (enc:v1). Renews shopify_access_token; each renewal replaces both.';
