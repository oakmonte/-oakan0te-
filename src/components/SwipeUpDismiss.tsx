import { useRef, type ReactNode } from "react";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";

/** Lets a banner that drops in from the top be flicked back up and away, like
 *  an iPhone notification. Dragging down only gives a little (rubber band).
 *  A short flick or a drag past ~40px dismisses; anything less springs back.
 *  The banner's own auto-hide timer is paused while a finger is on it.
 *
 *  A drag that ends on a button inside doesn't also count as a tap on it. */
export function SwipeUpDismiss({
  onDismiss,
  onHold,
  onRelease,
  children,
  className,
}: {
  onDismiss: () => void;
  /** Finger down on the banner: stop the auto-hide timer. */
  onHold?: () => void;
  /** Finger lifted without dismissing: restart it. */
  onRelease?: () => void;
  children: ReactNode;
  className?: string;
}) {
  const y = useMotionValue(0);
  const opacity = useTransform(y, [-90, 0], [0, 1]);
  const dragged = useRef(false);

  return (
    <motion.div
      className={className}
      style={{ y, opacity, touchAction: "none" }}
      drag="y"
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 1, bottom: 0.08 }}
      dragMomentum={false}
      onPointerDown={() => {
        dragged.current = false;
        onHold?.();
      }}
      onDragStart={() => {
        dragged.current = true;
      }}
      onDragEnd={(_, info) => {
        if (info.offset.y < -40 || info.velocity.y < -350) {
          void animate(y, -160, { duration: 0.18, ease: [0.4, 0, 1, 1] }).then(onDismiss);
        } else {
          onRelease?.();
        }
      }}
      onPointerUp={() => {
        if (!dragged.current) onRelease?.();
      }}
      onClickCapture={(e) => {
        if (dragged.current) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
    >
      {children}
    </motion.div>
  );
}
