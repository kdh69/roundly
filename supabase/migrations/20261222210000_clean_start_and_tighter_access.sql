-- New accounts start empty: no labs and no home base. Accounts that already exist
-- keep exactly what they have, including the 16 Atrium labs that used to be
-- built into the page.
alter table user_settings
  add column labs jsonb not null default '{}'::jsonb
    constraint user_settings_labs_shape check (jsonb_typeof(labs) = 'object' and pg_column_size(labs) < 100000),
  alter column home_label drop default,
  alter column home_lat drop default,
  alter column home_lng drop default;

update user_settings set labs = $labs${"info":"Atrium Health Patient Service Centers","phone":"704-512-7700","fax":"704-468-0039","sites":[
  {"n":"Morehead Medical Plaza","addr":"1025 Morehead Medical Dr, Suite 210, Charlotte, NC 28232","lat":35.2058,"lng":-80.8387,"hrs":"Mon–Fri 8–5 · closed 1–2","h":[{"d":[1,2,3,4,5],"o":480,"c":1020,"l":1}]},
  {"n":"Kenilworth","addr":"1237 Harding Pl, 2nd Floor, Charlotte, NC 28204","lat":35.2098,"lng":-80.8387,"hrs":"Open 7 days 8–5","h":[{"d":[0,1,2,3,4,5,6],"o":480,"c":1020}]},
  {"n":"SouthPark","addr":"4525 Cameron Valley Pkwy, 3rd Floor, Charlotte, NC 28211","lat":35.1472,"lng":-80.8246,"hrs":"Mon–Fri 8–5","h":[{"d":[1,2,3,4,5],"o":480,"c":1020}]},
  {"n":"University","note":"Inside 4000 Building, University Medical Park","addr":"101 E W.T. Harris Blvd, Suite 4102, Charlotte, NC 28262","lat":35.3052,"lng":-80.748,"hrs":"Mon–Fri 8–5","h":[{"d":[1,2,3,4,5],"o":480,"c":1020}]},
  {"n":"Mountain Island","addr":"9908 Couloak Dr, Suite 101, Charlotte, NC 28216","lat":35.3205,"lng":-80.9458,"hrs":"Mon–Fri 8–5 · closed 1–2","h":[{"d":[1,2,3,4,5],"o":480,"c":1020,"l":1}]},
  {"n":"Prosperity Crossing","addr":"5727 Prosperity Crossing Dr, Suite 1200, Charlotte, NC 28269","lat":35.3672,"lng":-80.7886,"hrs":"Mon–Fri 8–5 · closed 1–2","h":[{"d":[1,2,3,4,5],"o":480,"c":1020,"l":1}]},
  {"n":"Pineville","note":"Inside Pineville Medical Plaza","addr":"10650 Park Rd, Suite 240, Pineville, NC 28210","lat":35.0905,"lng":-80.8707,"hrs":"Mon–Fri 8–5","h":[{"d":[1,2,3,4,5],"o":480,"c":1020}]},
  {"n":"Union West","addr":"1100 Healing Way, Suite 14, Matthews, NC 28104","lat":35.0948,"lng":-80.6765,"hrs":"Mon–Fri 8–5 · closed 1–2","h":[{"d":[1,2,3,4,5],"o":480,"c":1020,"l":1}]},
  {"n":"Huntersville","addr":"16455 Statesville Rd, 1st Floor, Huntersville, NC 28078","lat":35.4388,"lng":-80.8661,"hrs":"Mon–Fri 8–5 · closed 1–2","h":[{"d":[1,2,3,4,5],"o":480,"c":1020,"l":1}]},
  {"n":"Steele Creek","addr":"13640 Steelecroft Pkwy, Suite 130, Charlotte, NC 28278","lat":35.0996,"lng":-80.9923,"hrs":"Mon–Fri 8–5 · closed 1–2","h":[{"d":[1,2,3,4,5],"o":480,"c":1020,"l":1}]},
  {"n":"Doby's Bridge","addr":"1935 Holbrook Rd, Fort Mill, SC 29715","lat":34.9828,"lng":-80.9192,"hrs":"Mon–Fri 8–5 · closed 1–2","h":[{"d":[1,2,3,4,5],"o":480,"c":1020,"l":1}]},
  {"n":"Union","note":"Inside Union Outpatient Pavilion","addr":"600 Hospital Dr, 1st Floor, Monroe, NC 28112","lat":34.9751,"lng":-80.5225,"hrs":"Mon–Fri 8–5","h":[{"d":[1,2,3,4,5],"o":480,"c":1020}]},
  {"n":"Gateway","addr":"1085 NorthEast Gateway Ct NE, Suite 140, Concord, NC 28025","lat":35.454,"lng":-80.5905,"hrs":"Mon–Fri 7–5 · Sat–Sun 8–5 (closed 1–2)","h":[{"d":[1,2,3,4,5],"o":420,"c":1020},{"d":[0,6],"o":480,"c":1020,"l":1}]},
  {"n":"Medical Arts","addr":"200 Medical Park Dr NE, 1st Floor, Concord, NC 28025","lat":35.4372,"lng":-80.6029,"hrs":"Mon–Fri 7–5","h":[{"d":[1,2,3,4,5],"o":420,"c":1020}]},
  {"n":"Rea Village","addr":"11530 Providence Rd, Suite 1100, Charlotte, NC 28277","lat":35.0525,"lng":-80.7697,"hrs":"Mon–Fri 8–5 · closed 1–2","h":[{"d":[1,2,3,4,5],"o":480,"c":1020,"l":1}]},
  {"n":"Link Landing","addr":"409 Olin Way, Suite 2100, Denver, NC 28037","lat":35.4475,"lng":-80.9991,"hrs":"Tue & Thu only 8–5 · closed 1–2","h":[{"d":[2,4],"o":480,"c":1020,"l":1}]}
]}$labs$::jsonb;

-- Second lock behind row level security. Supabase hands both API roles every
-- permission by default. RLS already blocks the rows, but signed-out visitors
-- need nothing at all, and signed-in people only need to work with rows.
revoke all on visits, extra_points, saved_patients, providers, user_settings from anon;
revoke truncate, references, trigger on visits, extra_points, saved_patients, providers, user_settings from authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke truncate, references, trigger on tables from authenticated;

-- Say who each rule is for, rather than leaving it open to every role.
alter policy "Users manage own visits" on visits to authenticated;
alter policy "Users manage own extra_points" on extra_points to authenticated;
alter policy "Users manage own saved_patients" on saved_patients to authenticated;
alter policy "Users manage own providers" on providers to authenticated;
alter policy "Users manage own settings" on user_settings to authenticated;
