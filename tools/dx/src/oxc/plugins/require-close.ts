import type { RuleTester } from "oxlint/plugins-dev";

/** oxlint doesn't export the type of a rule. */
export type OxlintRule = Parameters<RuleTester["run"]>[1];

type AstNode = { type: string; parent?: AstNode | null };

/** The classes to close at the end of the function creating them. */
const classesToClose = new Set(["CrossQuery"]);

const findParent = (
  node: AstNode,
  isMatch: (parent: AstNode) => boolean
): AstNode | undefined => {
  let { parent } = node;
  while (parent && !isMatch(parent)) {
    ({ parent } = parent);
  }
  return parent ?? undefined;
};

const isFunction = (node: AstNode): boolean => node.type.includes("Function");

const isFinalizer = (node: AstNode): boolean =>
  node.parent?.type === "TryStatement" &&
  (node.parent as AstNode & { finalizer?: unknown }).finalizer === node;

/** ie: `cross.close()` in a `finally`. */
const isClosedInFinally = ({ parent }: AstNode): boolean =>
  parent?.type === "MemberExpression" &&
  (parent as AstNode & { property: { name?: string } }).property.name ===
    "close" &&
  findParent(parent, isFinalizer) !== undefined;

/**
 * Report a `CrossQuery` created in a function and never safely closed: it needs
 * `await using`, or `close()` in a `finally`.
 *
 * The ones living longer are accepted: created outside of a function, in a class
 * field, or returned to the caller. The same rule is documented for the users in
 * `docs/content/docs/sqlduck/cross-query.mdx`.
 */
export const requireClose: OxlintRule = {
  meta: {
    type: "problem",
    messages: {
      missing:
        "Use `await using {{name}} = new {{type}}()`, or call `{{name}}.close()` in a `finally`.",
    },
  },
  create: (context) => {
    return {
      VariableDeclarator: (node) => {
        const { init, parent } = node;
        if (
          init?.type !== "NewExpression" ||
          init.callee.type !== "Identifier" ||
          !classesToClose.has(init.callee.name) ||
          (parent.type === "VariableDeclaration" &&
            parent.kind === "await using") ||
          findParent(node, isFunction) === undefined
        ) {
          return;
        }
        const [variable] = context.sourceCode.getDeclaredVariables(node);
        const isHandled = variable?.references.some(
          ({ identifier }) =>
            identifier.parent.type === "ReturnStatement" ||
            isClosedInFinally(identifier)
        );
        if (variable !== undefined && isHandled !== true) {
          context.report({
            node,
            messageId: "missing",
            data: { name: variable.name, type: init.callee.name },
          });
        }
      },
    };
  },
};
