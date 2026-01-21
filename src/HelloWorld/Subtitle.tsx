import React from "react";
import { interpolate, useCurrentFrame } from "remotion";

export const Subtitle: React.FC = () => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 30], [0, 1]);
  return (
    <div
      className="font-main text-[28px] text-center absolute bottom-[160px] w-full"
      style={{ opacity }}
    >
      Edit <code className="text-accent">src/Root.tsx</code> and save to reload.
    </div>
  );
};
