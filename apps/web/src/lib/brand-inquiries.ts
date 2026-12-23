export const stages={received:"已收件", reviewing:"處理中", contacted:"已聯繫",closed:"已結案"} as const;
export type Stage=keyof typeof stages;
export const directions={
  received:"團隊已收到資料。取得邀請資格或有進一步消息時，我們會使用你提供的信箱聯絡。",
  reviewing:"團隊正在檢視需求，暫時不需要重新送出。",
  contacted:"團隊已經聯繫你，請查看信箱及垃圾郵件匣。",
  closed:"這次申請或洽詢已結束。如仍有疑問，請由原信箱聯絡團隊。"
};
