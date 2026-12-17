"use client";
import { useMediaQuery } from "@/src/hooks";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";

export type BracketData = {
  score: number;
  created_at: string | null;
};

interface UserBracketChartProps {
  bracketData: BracketData[];
  lineColor: string;
}

const formatShortDate = (str: string) => {
  const date = new Date(str);
  return `${date.getMonth() + 1}/${date.getDate()}`;
};

export const UserBracketChart = ({
  bracketData,
  lineColor,
}: UserBracketChartProps) => {
  const isMobile = useMediaQuery("(max-width: 640px)");

  if (bracketData.length === 0) {
    return (
      <div className="w-full bg-blue-50 px-2 py-3 sm:p-4 rounded-md">
        <h2 className="text-base sm:text-lg text-center font-bold normal-case mb-2">
          Your Bracket Scores
        </h2>
        <p className="text-xl text-center text-gray-600">
          Play some tournaments to see your stats!
        </p>
      </div>
    );
  }

  return (
    <div className="w-full bg-blue-50 px-2 py-3 sm:p-4 rounded-md">
      <h2 className="text-base sm:text-lg text-center font-bold normal-case mb-2">
        Your Bracket Scores
      </h2>
      <ResponsiveContainer width="100%" height={isMobile ? 220 : 300}>
        <LineChart
          data={bracketData}
          margin={
            isMobile
              ? { top: 5, right: 10, bottom: 20, left: -10 }
              : { top: 5, right: 20, bottom: 5, left: 0 }
          }
        >
          <XAxis
            dataKey="created_at"
            tickFormatter={formatShortDate}
            tick={{ fontSize: isMobile ? 10 : 12 }}
            angle={isMobile ? -45 : 0}
            textAnchor={isMobile ? "end" : "middle"}
          />
          <YAxis hide={isMobile} tick={{ fontSize: 12 }} width={40} />
          <Tooltip
            labelFormatter={(label) =>
              typeof label === "string" || typeof label === "number"
                ? new Date(label).toLocaleDateString(undefined, {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })
                : label
            }
          />
          <CartesianGrid stroke="#eee" strokeDasharray="3 3" />
          <Line
            type="monotone"
            dataKey="score"
            stroke={lineColor}
            strokeWidth={2}
            dot={{ r: isMobile ? 3 : 4 }}
            activeDot={{ r: isMobile ? 5 : 6 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};
