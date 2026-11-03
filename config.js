// Configuração pública do Clube de Parceiros.
// A chave abaixo é a "publishable" do Supabase: feita para ficar no navegador.
// A segurança está nas políticas do banco (RLS), não nesta chave.
window.CLUBE_CONFIG = {
  SUPABASE_URL: 'https://otmioncaxvmiwhshumys.supabase.co',
  SUPABASE_KEY: 'sb_publishable_sST5jROb8LgwRhNF11UHHg_cXm0QYX_',
  CLUB_NAME: 'Clube de Parceiros',
  CITY_DEFAULT_SLUG: 'sinop-mt',
  // rótulo da cidade para visitantes sem login (a tabela de cidades só abre para quem entrou)
  CITY_LABEL: 'Sinop · MT',
  CONTACT_WHATSAPP: '5566997262555',
  // bucket público do Supabase Storage com as logos enviadas pelos parceiros
  LOGO_BUCKET: 'logos'
};
