import {
  operatingSystemLogos as logos,
  type OperatingSystemLogo,
} from "@solus/client-core/operating-system-logos";
import type { IconProps } from "@tabler/icons-react-native/types";
import { forwardRef } from "react";
import Svg, { Path } from "react-native-svg";

function logo(mark: OperatingSystemLogo) {
  return forwardRef<Svg, IconProps>(function OperatingSystemLogo(
    { size = 24, color = "currentColor", strokeWidth: _strokeWidth, ...props },
    ref,
  ) {
    return (
      <Svg ref={ref} width={size} height={size} viewBox={mark.viewBox} {...props}>
        {mark.parts.map((part) => (
          <Path
            key={part.d}
            d={part.d}
            fill={part.fill === "currentColor" ? color : part.fill}
            {...(part.outline ? { stroke: color, strokeOpacity: 0.45, strokeWidth: 0.8 } : {})}
          />
        ))}
      </Svg>
    );
  });
}

export const operatingSystemLogos = {
  "os.macos": logo(logos.macos),
  "os.windows": logo(logos.windows),
  "os.linux": logo(logos.linux),
};
