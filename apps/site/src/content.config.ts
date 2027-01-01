// The docs collection that Starlight renders. Its pages are the files in docs/ and CONTRIBUTING.md of the repository.

import { defineCollection } from 'astro:content';
import { docsSchema } from '@astrojs/starlight/schema';
import { repositoryDocsLoader } from './docs/loader';

export const collections = {
  docs: defineCollection({ loader: repositoryDocsLoader(), schema: docsSchema() }),
};
