import katex from 'katex';
import { useMemo } from 'react';

interface MathExprProps {
  latex: string;
  displayMode?: boolean;
  className?: string;
}

export function MathExpr({ latex, displayMode = false, className }: MathExprProps) {
  const html = useMemo(() => {
    return katex.renderToString(latex || '0', {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false
    });
  }, [latex, displayMode]);

  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
