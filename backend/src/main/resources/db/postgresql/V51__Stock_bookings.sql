-- Parts taken out of the stock of electronic parts. The stock itself stays in the state of the plugin; a booking
-- and the change of the stock are one transaction, and the name of the booking makes sure that it happens once.
create table stock_bookings (
  owner_id bigint not null references users(id) on delete cascade,
  id varchar(100) not null,
  digest char(64) not null,
  lines text not null,
  purpose varchar(300) not null,
  booked_by varchar(100) not null,
  created_at timestamptz not null default clock_timestamp(),
  reversed_at timestamptz,
  primary key (owner_id, id)
);
create index stock_bookings_newest on stock_bookings (owner_id, created_at desc);
alter table stock_bookings enable row level security;
alter table stock_bookings force row level security;
create policy owner_only on stock_bookings using ((select application.is_system()) or owner_id = (select application.current_owner_id()));
