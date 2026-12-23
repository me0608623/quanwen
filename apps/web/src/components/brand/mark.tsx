import s from "./mark.module.css";

const leaf =
  "M4 8Q24 2 45 13V48Q30 41 15 44V81L4 93Z M15 15V21Q26 20 36 24V18Q25 14 15 15Z M15 29V35Q25 34 36 37.5V31.5Q26 28 15 29Z";

export function Mark({
  reverse = false,
  animate = false,
  size = 42,
}: {
  reverse?: boolean;
  animate?: boolean;
  size?: number;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      fillRule="evenodd"
      className={animate ? s.open : undefined}
    >
      {["#BD5734", "#32614F"].map((color, i) => (
        <g
          key={color}
          transform={i ? "translate(100 0) scale(-1 1)" : undefined}
        >
          <g className={s.page}>
            <path fill={reverse ? "currentColor" : color} d={leaf} />
            {!reverse && (
              <path fill={i ? "#82A28B" : "#E49D75"} d="M4 93L15 73L23 85Z" />
            )}
          </g>
        </g>
      ))}
      <path
        className={s.voice}
        fill={reverse ? "currentColor" : "#193F2C"}
        d="M27 59Q27 52 34 52H66Q73 52 73 59V77Q73 84 66 84H48L34 95V84Q27 84 27 77Z M37 61V75H63V61Z"
      />
    </svg>
  );
}
