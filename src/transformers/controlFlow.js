import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

export function controlFlowTransformer(ast) {
  let changes = 0;

  traverse(ast, {
    SwitchStatement(path) {
      const { node } = path;
      
      if (t.isCallExpression(node.discriminant)) {
        const callee = node.discriminant.callee;
        if (t.isMemberExpression(callee) && 
            t.isStringLiteral(callee.object) &&
            t.isIdentifier(callee.property) && 
            callee.property.name === 'split') {
          
          const stringVal = callee.object.value;
          const splitArg = node.discriminant.arguments[0];
          
          if (t.isStringLiteral(splitArg)) {
            const orderArray = stringVal.split(splitArg.value);
            
            const caseMap = new Map();
            for (const caseNode of node.cases) {
              if (caseNode.test && t.isStringLiteral(caseNode.test)) {
                caseMap.set(caseNode.test.value, caseNode.consequent);
              }
            }

            if (caseMap.size > 0 && orderArray.length > 0) {
              const reorderedStatements = [];
              for (const key of orderArray) {
                if (caseMap.has(key)) {
                  const statements = caseMap.get(key);
                  for (const stmt of statements) {
                    if (!t.isBreakStatement(stmt) && !t.isContinueStatement(stmt)) {
                      reorderedStatements.push(stmt);
                    }
                  }
                }
              }
              
              if (reorderedStatements.length > 0) {
                const parent = path.parentPath;
                if (t.isBlockStatement(parent.node)) {
                  path.replaceWithMultiple(reorderedStatements);
                  changes++;
                }
              }
            }
          }
        }
      }
    },

    WhileStatement(path) {
      const { node } = path;
      
      if (t.isBooleanLiteral(node.test) && node.test.value === true) {
        if (t.isBlockStatement(node.body)) {
          const body = node.body.body;
          const lastStmt = body[body.length - 1];
          
          if (t.isBreakStatement(lastStmt)) {
            const statementsToKeep = body.slice(0, -1);
            path.replaceWithMultiple(statementsToKeep);
            changes++;
          }
        }
      }
    },

    SequenceExpression(path) {
      const { node } = path;
      
      if (node.expressions.length === 1) {
        path.replaceWith(node.expressions[0]);
        changes++;
      }
    }
  });

  return { changes };
}
