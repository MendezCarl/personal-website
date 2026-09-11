import { ExperienceItem } from '../components/ExperienceItem'
import { universityExperiences, researchExperiences, teachingExperiences } from '../data/experiences'

export function ExperiencesPage() {
  return (
    <div className="introduction">
      <div className="description experienceSections">
        <section className="experienceSection">
          <p className="sectionTitle">university</p>
          {universityExperiences.map((exp, i) => (
            <ExperienceItem key={i} exp={exp} bulletLabel="relevant coursework:" />
          ))}
        </section>
        <section className="experienceSection">
          <p className="sectionTitle">research</p>
          {researchExperiences.map((exp, i) => (
            <ExperienceItem key={i} exp={exp} />
          ))}
        </section>
        <section className="experienceSection">
          <p className="sectionTitle">teaching</p>
          {teachingExperiences.map((exp, i) => (
            <ExperienceItem key={i} exp={exp} />
          ))}
        </section>
      </div>
    </div>
  )
}
