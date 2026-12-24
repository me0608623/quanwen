export function QualityNext({ issues, eligible }: { issues?: readonly string[]; eligible: boolean }) {
  if (!issues) {
    return null;
  }

  if (eligible) {
    return (
      <section className="rounded-lg border border-green-800 bg-green-900 p-3 text-sm text-green-50">
        <p className="break-words">下一步可由管理員評估，系統不會自動提高比例。</p>
      </section>
    );
  }

  const messages = Array.from(new Set(issues.map((issue) => issue.trim()).filter((issue) => issue.length > 0)));

  if (messages.length === 0) {
    return null;
  }

  return (
    <section className="rounded-lg border border-green-800 bg-green-900 p-3 text-sm text-green-50">
      <details>
        <summary className="min-h-11 cursor-pointer py-3 font-medium">
          待完成的驗證（{messages.length}）
        </summary>
        <ul className="mt-1 list-disc space-y-1 pl-5 sm:pl-6">
          {messages.map((message) => (
            <li key={message} className="break-words">
              {message}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
