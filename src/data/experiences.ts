import type { Experience } from '../types'

export const workExperiences: Experience[] = [
  {
    role: 'software engineer intern',
    company: 'ufit research computing',
    date: 'august 2026 - present',
    descriptions: [
      'programmed linux shell tools to deploy, test, troubleshoot, and maintain applications running across HPC environments',
      'created HPC module usage statistics monitoring software to identify adoption trends and potential deprecation candidates',
    ]
  },
  {
    role: 'software engineer intern',
    company: 'streamline technologies',
    date: 'may 2026 - aug 2026',
    descriptions: [
      'developed e2e testing infrastructure using Playwright, Lighthouse CI, GoogleTest (GTest), integrating frontend and C++ unit, regression, and performance testing into Github Actions CI/CD workflows',
      'optimized dashboard performance by implementing lazy-loading, reducing inital page load times by 70% across workflows',
      'redesigned an internal notification service by extending the backend, evolving the MySQL schema, and automating manual workflows to reducing processing time from 48 hours to 8 hours while eliminating cross-team handoffs',
    ]
  },

]

export const universityExperiences: Experience[] = [
  {
    role: 'computer science',
    company: 'university of florida',
    date: '2023 - Present',
    descriptions: [
      'data structures and algorithms',
      'linear algebra']
  }
]

export const researchExperiences: Experience[] = [
  {
    role: 'research assistant',
    company: 'uf smartsystem lab',
    date: 'may 2025 - present',
    descriptions: [
      'spearheaded the frontend development for the Parkinson\'s AI Diagnosis tool using react and tailwind css',
      'implemented 10+ RESTful APIs with fastAPI to streamline communication between frontend and backend processing',
      'designed computer vision sequence models quantifying Parkinson\'s paitent treatment progress',
    ]
  }
]

export const teachingExperiences: Experience[] = [
  {
    role: 'undergraduate teaching assistant for programming fundamentals I and II',
    company: 'uf cise',
    date: 'aug 2025 - may 2026',
    descriptions: [
      'supported 500+ students in mastering Python and C++ concepts including OOP and Git through 80+ office hours',
      'instructed 34 students weekly in a dedicated C++ discussion section covering pointers and dynamic memory',
      'collaborated with the instructor to refine curriculum across 28+ TAs and 18+ discussion sections, introducing deadline announcements and accessibility guidelines',
    ]
  },
]
