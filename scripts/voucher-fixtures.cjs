// Load only after member-mail-test.cjs, on an isolated PGlite instance.
const fs = require('node:fs'),
  path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const local = require('node:module').createRequire(path.resolve('apps/api/dist/main.js'));
const env = process.env;
if (
  env.NODE_ENV !== 'test' ||
  env.USE_PG_MEM !== 'true' ||
  env.RENDER ||
  env.QW_MEMBER_MAIL_KEY !== 'synthetic' ||
  env.DATABASE_URL !== 'postgres://127.0.0.1:1/disabled' ||
  !env.QW_MAIL_TEST_DIR ||
  env.QW_VOUCHER_KEY
)
  throw Error('Isolated voucher test only');
env.QW_VOUCHER_KEY = randomBytes(32).toString('hex');
env.QW_VOUCHER_HOSTS = 'issuer.invalid';
env.QW_VOUCHER_SALES = '1';
const setup = local('./deployment/closed-database'),
  install = setup.closedTables;
setup.closedTables = async (pg) => {
  await install(pg);
  const email = randomUUID() + '@example.com',
    password = randomUUID(),
    survey = randomUUID();
  const {
    rows: [{ id }],
  } = await pg.query(
    `INSERT INTO users(email,password_hash,role,display_name,email_verified,role_selected_at,email_opt_out)
 VALUES($1,$2,'respondent','試領會員',true,now(),true) RETURNING id`,
    [email, await local('bcryptjs').hash(password, 12)],
  );
  await pg.query('INSERT INTO respondent_profiles(user_id,is_onboarding_done) VALUES($1,true)', [id]);
  await pg.query('INSERT INTO wallets(user_id,cash_balance) VALUES($1,60)', [id]);
  await pg.query(
    `INSERT INTO surveys(id,surveyor_id,title,type,status,reward_mode,reward_points)
 SELECT $1,user_id,'會員兌換操作體驗','standard','closed','fixed',60 FROM member_staff LIMIT 1`,
    [survey],
  );
  await pg.query(`INSERT INTO survey_responses(survey_id,respondent_id,status) VALUES($1,$2,'rewarded')`, [
    survey,
    id,
  ]);
  await pg.query(
    `INSERT INTO transactions(user_id,type,status,amount,related_survey_id,related_response_id,completed_at)
 SELECT respondent_id,'reward_in','success',60,survey_id,id,now() FROM survey_responses WHERE survey_id=$1`,
    [survey],
  );
  await pg.query(
    `INSERT INTO journal_entries(transaction_id,account_name,credit_amount)
 SELECT id,'wallet_'||user_id,60 FROM transactions WHERE related_survey_id=$1`,
    [survey],
  );
  await pg.query(
    `INSERT INTO transactions(user_id,type,status,amount,related_survey_id,related_response_id,completed_at)
 SELECT s.surveyor_id,'reward_out','success',60,s.id,r.id,now() FROM survey_responses r JOIN surveys s ON s.id=r.survey_id WHERE s.id=$1`,
    [survey],
  );
  await pg.query(
    `WITH funding AS (INSERT INTO transactions(user_id,type,status,amount,completed_at)
 SELECT user_id,'deposit','success',60,now() FROM member_staff RETURNING id,user_id)
 INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
 SELECT id,'escrow_mock',60,0 FROM funding
 UNION ALL SELECT id,'wallet_'||user_id,0,60 FROM funding
 UNION ALL SELECT id,'reward_payable',60,0 FROM transactions WHERE type='reward_in' AND related_survey_id=$1
 UNION ALL SELECT id,'reward_payable',0,60 FROM transactions WHERE type='reward_out' AND related_survey_id=$1
 UNION ALL SELECT id,'wallet_'||user_id,60,0 FROM transactions WHERE type='reward_out' AND related_survey_id=$1`,
    [survey],
  );
  fs.writeFileSync(
    path.join(env.QW_MAIL_TEST_DIR, 'voucher-member.json'),
    JSON.stringify({ email, password, survey }),
    { mode: 0o600 },
  );
};
