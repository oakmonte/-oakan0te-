import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";

/** A password box with an eye that shows what's being typed. Hides itself again
 *  when its form is sent. The eye takes the box's own text colour. */
export function PasswordInput({
  className = "",
  ref,
  ...props
}: Omit<ComponentProps<"input">, "type">) {
  const [show, setShow] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const form = wrap.current?.closest("form");
    const hide = () => setShow(false);
    form?.addEventListener("submit", hide);
    return () => form?.removeEventListener("submit", hide);
  }, []);

  return (
    <div ref={wrap} className="relative">
      <input
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        {...props}
        ref={ref}
        type={show ? "text" : "password"}
        // Edge draws an eye of its own.
        className={`${className} !pr-14 [&::-ms-reveal]:hidden`}
      />
      <button
        type="button"
        aria-label={show ? "Hide password" : "Show password"}
        // Keeps the keyboard up and the cursor where it was.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShow((v) => !v)}
        className="absolute inset-y-0 right-1 flex w-12 items-center justify-center rounded-full opacity-55 hover:opacity-100"
      >
        {show ? <EyeOff size={19} /> : <Eye size={19} />}
      </button>
    </div>
  );
}
