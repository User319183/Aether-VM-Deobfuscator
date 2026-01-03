#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import fs from 'fs';
import path from 'path';
import { Deobfuscator } from './deobfuscator.js';

const program = new Command();

program
  .name('aether-deob')
  .description('Deobfuscate JavaScript code protected by Aether PS VM obfuscator')
  .version('1.0.0')
  .argument('<input>', 'Path to the obfuscated JavaScript file')
  .option('-o, --output <file>', 'Output file path (defaults to console)')
  .option('--show-before', 'Show the original obfuscated code before deobfuscation')
  .option('--verbose', 'Show detailed transformation information')
  .option('--no-rename', 'Skip variable renaming')
  .action(async (input, options) => {
    try {
      if (!fs.existsSync(input)) {
        console.error(chalk.red(`Error: File not found: ${input}`));
        process.exit(1);
      }

      const code = fs.readFileSync(input, 'utf-8');

      if (options.showBefore) {
        console.log(chalk.cyan('\n=== Original Code (first 500 chars) ==='));
        console.log(chalk.gray(code.substring(0, 500) + (code.length > 500 ? '...' : '')));
      }

      const spinner = ora('Analyzing obfuscation patterns...').start();

      const deobfuscator = new Deobfuscator({
        verbose: options.verbose,
        renameVariables: options.rename !== false
      });

      spinner.text = 'Applying deobfuscation transformations...';

      const result = await deobfuscator.deobfuscate(code);

      spinner.succeed(chalk.green('Deobfuscation complete!'));

      console.log(chalk.cyan('\n=== Deobfuscation Summary ==='));
      console.log(`  Transformations applied: ${chalk.yellow(result.transformationsApplied)}`);
      
      for (const [name, count] of Object.entries(result.stats)) {
        console.log(`    - ${name}: ${chalk.yellow(count)} changes`);
      }

      if (options.output) {
        fs.writeFileSync(options.output, result.code);
        console.log(chalk.green(`\nDeobfuscated code saved to: ${options.output}`));
      } else {
        console.log(chalk.cyan('\n=== Deobfuscated Code ==='));
        console.log(result.code);
      }

      if (result.warnings.length > 0) {
        console.log(chalk.yellow('\n=== Warnings ==='));
        result.warnings.forEach(w => console.log(chalk.yellow(`  - ${w}`)));
      }

    } catch (error) {
      console.error(chalk.red(`\nError: ${error.message}`));
      if (options.verbose) {
        console.error(chalk.gray(error.stack));
      }
      process.exit(1);
    }
  });

program.parse();
