// Synthetic participants for the disposable in-memory CI database only.
export function trustFixtures(AA_ID: string, BB_ID: string) {
  return `INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888101','${BB_ID}','閱讀偏好・甲卷','mutual','published',0,9999,now(),NULL);
INSERT INTO survey_questions(survey_id,type,title,sort_order,is_required,config) VALUES
   ('88888888-8888-4888-8888-888888888101','text','請分享最近一次印象深刻的體驗',0,true,'{"inputType":"long"}');
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888201','${AA_ID}','閱讀偏好・乙卷','mutual','published',0,9999,now(),NULL);
INSERT INTO survey_questions(survey_id,type,title,sort_order,is_required,config) VALUES
   ('88888888-8888-4888-8888-888888888201','text','請分享最近一次印象深刻的體驗',0,true,'{"inputType":"long"}');
INSERT INTO mutual_pairs(id,status,a_user_id,a_survey_id,b_user_id,b_survey_id,matched_at,expires_at) VALUES
 ('88888888-8888-4888-8888-888888888801','matched','${BB_ID}','88888888-8888-4888-8888-888888888101','${AA_ID}','88888888-8888-4888-8888-888888888201',now(),now()+interval '72 hours');
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888102','${BB_ID}','外部問卷試填・甲卷','mutual','published',0,9999,now(),'https://example.test/survey');
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888202','${AA_ID}','外部問卷試填・乙卷','mutual','published',0,9999,now(),'https://example.test/survey');
INSERT INTO mutual_pairs(id,status,a_user_id,a_survey_id,b_user_id,b_survey_id,matched_at,expires_at) VALUES
 ('88888888-8888-4888-8888-888888888802','matched','${BB_ID}','88888888-8888-4888-8888-888888888102','${AA_ID}','88888888-8888-4888-8888-888888888202',now(),now()+interval '72 hours');
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888103','${BB_ID}','候審範例・甲卷','mutual','published',0,9999,now(),NULL);
INSERT INTO survey_questions(survey_id,type,title,sort_order,is_required,config) VALUES
   ('88888888-8888-4888-8888-888888888103','text','請分享最近一次印象深刻的體驗',0,true,'{"inputType":"long"}');
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888203','${AA_ID}','候審範例・乙卷','mutual','published',0,9999,now(),NULL);
INSERT INTO survey_questions(survey_id,type,title,sort_order,is_required,config) VALUES
   ('88888888-8888-4888-8888-888888888203','text','請分享最近一次印象深刻的體驗',0,true,'{"inputType":"long"}');
INSERT INTO mutual_pairs(id,status,a_user_id,a_survey_id,b_user_id,b_survey_id,matched_at,expires_at) VALUES
 ('88888888-8888-4888-8888-888888888803','matched','${BB_ID}','88888888-8888-4888-8888-888888888103','${AA_ID}','88888888-8888-4888-8888-888888888203',now(),now()+interval '72 hours');
INSERT INTO survey_responses(id,survey_id,respondent_id,status,quality_score,submitted_at) VALUES ('88888888-8888-4888-8888-888888888903','88888888-8888-4888-8888-888888888203','${BB_ID}','pending_review',61,now());
  UPDATE mutual_pairs SET a_response_id='88888888-8888-4888-8888-888888888903' WHERE id='88888888-8888-4888-8888-888888888803';
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888104','${BB_ID}','外部互評・甲卷','mutual','published',0,9999,now(),'https://example.test/survey');
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888204','${AA_ID}','外部互評・乙卷','mutual','published',0,9999,now(),'https://example.test/survey');
INSERT INTO mutual_pairs(id,status,a_user_id,a_survey_id,b_user_id,b_survey_id,matched_at,expires_at) VALUES
 ('88888888-8888-4888-8888-888888888804','matched','${BB_ID}','88888888-8888-4888-8888-888888888104','${AA_ID}','88888888-8888-4888-8888-888888888204',now(),now()+interval '72 hours');
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888105','${BB_ID}','城市散步・甲卷','mutual','published',0,9999,now(),NULL);
INSERT INTO survey_questions(survey_id,type,title,sort_order,is_required,config) VALUES
   ('88888888-8888-4888-8888-888888888105','text','請分享最近一次印象深刻的體驗',0,true,'{"inputType":"long"}');
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888205','${AA_ID}','城市散步・乙卷','mutual','published',0,9999,now(),NULL);
INSERT INTO survey_questions(survey_id,type,title,sort_order,is_required,config) VALUES
   ('88888888-8888-4888-8888-888888888205','text','請分享最近一次印象深刻的體驗',0,true,'{"inputType":"long"}');
INSERT INTO mutual_pairs(id,status,a_user_id,a_survey_id,b_user_id,b_survey_id,matched_at,expires_at) VALUES
 ('88888888-8888-4888-8888-888888888805','matched','${BB_ID}','88888888-8888-4888-8888-888888888105','${AA_ID}','88888888-8888-4888-8888-888888888205',now(),now()+interval '72 hours');
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at) VALUES ('88888888-8888-4888-8888-888888888001','${BB_ID}','城市散步與休息習慣','standard','published',0,100,now());
INSERT INTO survey_questions(survey_id,type,title,sort_order,is_required,config) VALUES
 ('88888888-8888-4888-8888-888888888001','text','你最喜歡在哪裡散步？',0,true,'{"inputType":"short"}'),
 ('88888888-8888-4888-8888-888888888001','text','聯絡電話',1,false,'{"inputType":"short"}');
`;
}
