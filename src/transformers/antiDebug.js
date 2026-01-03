import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

export function antiDebugTransformer(ast) {
  let changes = 0;

  traverse(ast, {
    ExpressionStatement(path) {
      const { node } = path;
      
      if (t.isCallExpression(node.expression)) {
        const call = node.expression;
        
        if (t.isMemberExpression(call.callee)) {
          const obj = call.callee.object;
          const prop = call.callee.property;
          
          if (t.isIdentifier(obj) && obj.name === 'console' &&
              t.isIdentifier(prop) && prop.name === 'clear') {
            path.remove();
            changes++;
            return;
          }
        }
      }
    },

    ForStatement(path) {
      const { node } = path;
      
      if (t.isBinaryExpression(node.test) && 
          node.test.operator === '<' &&
          t.isNumericLiteral(node.test.right)) {
        const limit = node.test.right.value;
        
        if (limit >= 10000) {
          if (t.isBlockStatement(node.body)) {
            if (node.body.body.length === 0) {
              path.remove();
              changes++;
              return;
            }
            
            if (node.body.body.length === 1) {
              const stmt = node.body.body[0];
              if (t.isExpressionStatement(stmt) && t.isAssignmentExpression(stmt.expression)) {
                const assign = stmt.expression;
                if (t.isBinaryExpression(assign.right) && 
                    assign.right.operator === '%') {
                  path.remove();
                  changes++;
                  return;
                }
              }
            }
          }
          
          if (t.isEmptyStatement(node.body)) {
            path.remove();
            changes++;
            return;
          }
        }
      }
    },

    WhileStatement(path) {
      const { node } = path;
      
      if (t.isBooleanLiteral(node.test) && node.test.value === true) {
        if (t.isBlockStatement(node.body) && node.body.body.length === 0) {
          path.remove();
          changes++;
          return;
        }
      }
    },

    IfStatement(path) {
      const { node } = path;

      if (t.isLogicalExpression(node.test) && node.test.operator === '||') {
        const parts = [node.test.left, node.test.right];
        let hasTimingCheck = false;
        let hasFlagCheck = false;
        
        for (const part of parts) {
          if (isTimingCompare(part)) hasTimingCheck = true;
          if (isFlagCheck(part)) hasFlagCheck = true;
        }
        
        if (hasTimingCheck || hasFlagCheck) {
          if (hasAntiDebugConsequent(node.consequent)) {
            path.remove();
            changes++;
            return;
          }
        }
      }
      
      if (t.isBinaryExpression(node.test)) {
        const { left, right, operator } = node.test;
        
        if ((operator === '>' || operator === '>=') && t.isNumericLiteral(right)) {
          const threshold = right.value;
          
          if (threshold === 100 || threshold === 500 || threshold === 25 || threshold === 2) {
            if (hasAntiDebugConsequent(node.consequent)) {
              path.remove();
              changes++;
              return;
            }
          }
        }
      }
    },

    TryStatement(path) {
      const { node } = path;
      
      if (t.isBlockStatement(node.block)) {
        let hasDefineProperty = false;
        let hasConsoleLog = false;
        
        for (const stmt of node.block.body) {
          if (t.isExpressionStatement(stmt) && t.isCallExpression(stmt.expression)) {
            const call = stmt.expression;
            
            if (t.isMemberExpression(call.callee)) {
              const obj = call.callee.object;
              const prop = call.callee.property;
              
              if (t.isIdentifier(obj) && obj.name === 'Object' &&
                  t.isIdentifier(prop) && prop.name === 'defineProperty') {
                hasDefineProperty = true;
              }
              
              if (t.isIdentifier(obj) && obj.name === 'console' &&
                  t.isIdentifier(prop) && prop.name === 'log') {
                hasConsoleLog = true;
              }
            }
          }
        }
        
        if (hasDefineProperty && hasConsoleLog) {
          path.remove();
          changes++;
          return;
        }
      }
    },

    VariableDeclarator(path) {
      const { node } = path;
      
      if (t.isStringLiteral(node.init) && node.init.value === 'debugger') {
        const parentDecl = path.parentPath;
        if (t.isVariableDeclaration(parentDecl.node) && parentDecl.node.declarations.length === 1) {
          parentDecl.remove();
        } else {
          path.remove();
        }
        changes++;
        return;
      }
    },

    VariableDeclaration(path) {
      const { node } = path;
      
      if (node.declarations.length === 1) {
        const decl = node.declarations[0];
        if (t.isIdentifier(decl.id) && t.isCallExpression(decl.init)) {
          const call = decl.init;
          if (t.isMemberExpression(call.callee) &&
              t.isIdentifier(call.callee.object) && call.callee.object.name === 'performance' &&
              t.isIdentifier(call.callee.property) && call.callee.property.name === 'now') {
            
            const binding = path.scope.getBinding(decl.id.name);
            if (binding && binding.references === 0) {
              path.remove();
              changes++;
              return;
            }
          }
        }
      }
    },

    ObjectExpression(path) {
      const { node, parent } = path;
      
      if (!t.isVariableDeclarator(parent)) return;
      
      let hasNumericProp = false;
      let hasBooleanProp = false;
      let hasGetter = false;
      let hasSetter = false;
      
      for (const prop of node.properties) {
        if (t.isObjectProperty(prop)) {
          if (t.isIdentifier(prop.key) && /^_[a-f0-9]+$/.test(prop.key.name)) {
            if (t.isNumericLiteral(prop.value)) hasNumericProp = true;
            if (t.isBooleanLiteral(prop.value)) hasBooleanProp = true;
          }
        }
        if (t.isObjectMethod(prop)) {
          if (prop.kind === 'get') hasGetter = true;
          if (prop.kind === 'set') hasSetter = true;
        }
      }
      
      if (hasNumericProp && hasBooleanProp && hasGetter && hasSetter) {
        if (node.properties.length <= 4) {
          const parentPath = path.parentPath;
          if (t.isVariableDeclarator(parentPath.node)) {
            const grandparent = parentPath.parentPath;
            if (t.isVariableDeclaration(grandparent.node) && grandparent.node.declarations.length === 1) {
              grandparent.remove();
              changes++;
              return;
            }
          }
        }
      }
    }
  });

  return { changes };
}

function isTimingCompare(node) {
  if (!t.isBinaryExpression(node)) return false;
  if (node.operator !== '>' && node.operator !== '>=') return false;
  
  if (t.isNumericLiteral(node.right)) {
    const val = node.right.value;
    if (val === 100 || val === 500 || val === 25) return true;
  }
  
  if (t.isBinaryExpression(node.left) && node.left.operator === '-') {
    return isPerformanceNow(node.left.left) || isPerformanceNow(node.left.right);
  }
  
  return false;
}

function isFlagCheck(node) {
  if (t.isMemberExpression(node)) {
    if (t.isIdentifier(node.property) && /^_[a-f0-9]+$/.test(node.property.name)) {
      return true;
    }
  }
  return false;
}

function isPerformanceNow(node) {
  if (!t.isCallExpression(node)) return false;
  
  const callee = node.callee;
  if (!t.isMemberExpression(callee)) return false;
  
  return t.isIdentifier(callee.object) && callee.object.name === 'performance' &&
         t.isIdentifier(callee.property) && callee.property.name === 'now';
}

function hasAntiDebugConsequent(node) {
  if (!t.isBlockStatement(node)) return false;
  
  for (const stmt of node.body) {
    if (t.isForStatement(stmt)) {
      if (t.isBlockStatement(stmt.body) && stmt.body.body.length === 0) {
        return true;
      }
      if (t.isEmptyStatement(stmt.body)) {
        return true;
      }
    }
    
    if (t.isExpressionStatement(stmt) && t.isAssignmentExpression(stmt.expression)) {
      const assign = stmt.expression;
      if (t.isObjectExpression(assign.right) && assign.right.properties.length === 0) {
        return true;
      }
    }
  }
  
  return false;
}
