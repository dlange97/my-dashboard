import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import IconButton from "../ui/IconButton";
import { Input } from "../ui/Input";
import "./auth-layout.css";

/** Password input with a show/hide toggle. Props go to the <input>. */
const PasswordInput = React.forwardRef(function PasswordInput(
  { show, onToggle, ...props },
  ref,
) {
  const { t } = useTranslation();
  return (
    <div className="auth-password">
      <Input ref={ref} type={show ? "text" : "password"} {...props} />
      <IconButton
        icon={show ? "eyeOff" : "eye"}
        label={t("auth.login.showPassword", "Show password")}
        pressed={show}
        variant="ghost"
        onClick={onToggle}
      />
    </div>
  );
});

export default PasswordInput;
