-- Fields the user edited by hand. Background jobs leave these alone instead of
-- overwriting them with the page's own title or freshly extracted tags.
alter table discovery
  add column if not exists title_edited boolean not null default false,
  add column if not exists tags_edited boolean not null default false;
