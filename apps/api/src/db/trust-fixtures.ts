// Synthetic participants for the disposable in-memory CI database only.
export function trustFixtures(AA_ID: string, BB_ID: string) {
  const mixed = [2, 3, 4, 5, 6].map(index => {
    const id = (part: number) => '88888888-8888-4888-8888-8888888890' + index + part;
    // Fixed equivalent of the AI designer's room scenario for reproducible browser tests.
    const situational = index >= 4;
    const title = situational ? '活動通知：「公園導覽」將在二樓舉行。依照通知，活動在哪一層樓？' : '請在這一格輸入數字 2';
    const config = JSON.stringify({
      sectionBreak: {name:'體驗回饋'}, isAttentionCheck:true,
      ...(situational ? {correctValue:'二樓',kind:'situational'} : {correctValue:'2',inputType:'short'}),
    });
    return `
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,estimated_minutes)
 VALUES ('${id(0)}','${BB_ID}','公園散步習慣・分流 ${index}','standard','published',0,100,now(),5);
INSERT INTO survey_questions(id,survey_id,type,title,sort_order,is_required,config) VALUES
 ('${id(1)}','${id(0)}','single_choice','最近有到公園散步嗎？',0,true,'{"skipLogic":[{"selectedOptionLabel":"沒有散步","skipToQuestionIndex":2}]}'),
 ('${id(2)}','${id(0)}','text','通常在哪裡散步？',10,false,'{"inputType":"short"}'),
 ('${id(3)}','${id(0)}','${situational ? 'single_choice' : 'text'}','${title}',20,true,'${config}'),
 ('${id(4)}','${id(0)}','text','期待公園增加哪些設施？',30,true,'{"inputType":"long"}');
INSERT INTO question_options(id,question_id,label,sort_order) VALUES
 ('${id(5)}','${id(1)}','有去散步',0), ('${id(6)}','${id(1)}','沒有散步',1);
${situational ? `INSERT INTO question_options(question_id,label,sort_order) VALUES
 ('${id(3)}','一樓',0), ('${id(3)}','二樓',1), ('${id(3)}','三樓',2), ('${id(3)}','四樓',3);` : ''}
INSERT INTO survey_logic_rules(survey_id,trigger_question_id,condition,action,target_question_id)
 VALUES ('${id(0)}','${id(2)}','is_empty','hide','${id(3)}');`;
  }).join('\n');
  return `${mixed}
INSERT INTO surveys (id,surveyor_id,title,type,status,reward_points,target_count,published_at,external_url) VALUES ('88888888-8888-4888-8888-888888888101','${BB_ID}','閱讀偏好・甲卷','mutual','published',0,9999,now(),NULL);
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
