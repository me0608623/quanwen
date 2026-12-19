import { SURVEY_MODELS, type SurveyModel } from '@/lib/survey-models';

interface Props {
  label: string;
  value: SurveyModel;
  onChange: (model: SurveyModel) => void;
  disabled?: boolean;
}

export function SurveyModelSelect({ label, value, onChange, disabled }: Props) {
  return (
    <label className="inline-flex max-w-full flex-wrap items-center gap-2 text-xs font-medium text-slate-700">
      {label}
      <select
        className="min-h-10 max-w-full rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 disabled:opacity-60"
        value={value}
        disabled={disabled}
        onChange={event => onChange(event.target.value as SurveyModel)}
      >
        {Object.entries(SURVEY_MODELS).map(([key, name]) => (
          <option key={key} value={key}>{name}</option>
        ))}
      </select>
    </label>
  );
}
